import fs from 'fs';
import path from 'path';
import { fork } from 'child_process';
import { pathToFileURL } from 'url';
import { tool, StructuredTool } from "@langchain/core/tools";
import { z } from "zod";
import type { ToolDefinition } from './builtin-tools';

const PLUGIN_TIMEOUT_MS = 15_000;

export interface PluginRecord {
  id: string;
  displayName: string;
  sourcePath: string;
  entryPath?: string;
  kind: 'package' | 'legacy';
  enabled: boolean;
  status: 'loaded' | 'error';
  error?: string;
  tools: string[];
}

interface PluginModuleInfo {
  id: string;
  displayName: string;
  manifest: {
    id: string;
    description: string;
    schema: Record<string, z.ZodTypeAny>;
  };
  entryPath: string;
  source: string;
}

export class PluginLoader {
  private pluginsPath: string;
  private tools: StructuredTool[] = [];
  private toolDefinitions: ToolDefinition[] = [];
  private pluginRecords: PluginRecord[] = [];

  constructor(pluginsPath: string) {
    this.pluginsPath = pluginsPath;
  }

  private getStatePath() {
    return path.join(this.pluginsPath, '.plugin-state.json');
  }

  private readState(): Record<string, { enabled?: boolean }> {
    const statePath = this.getStatePath();
    if (!fs.existsSync(statePath)) {
      return {};
    }

    try {
      return JSON.parse(fs.readFileSync(statePath, 'utf-8'));
    } catch {
      return {};
    }
  }

  private writeState(state: Record<string, { enabled?: boolean }>) {
    fs.mkdirSync(this.pluginsPath, { recursive: true });
    fs.writeFileSync(this.getStatePath(), JSON.stringify(state, null, 2), 'utf-8');
  }

  private getRunnerPath() {
    return path.join(__dirname, 'plugin-runner.cjs');
  }

  private executeIsolatedPlugin(entryPath: string, input: unknown) {
    return new Promise<unknown>((resolve, reject) => {
      const child = fork(this.getRunnerPath(), {
        cwd: path.dirname(entryPath),
        env: {},
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      });

      const timer = setTimeout(() => {
        child.kill();
        reject(new Error('Plugin execution timed out'));
      }, PLUGIN_TIMEOUT_MS);

      child.once('message', (message: { ok?: boolean; result?: unknown; error?: string }) => {
        clearTimeout(timer);
        child.kill();

        if (message.ok) {
          resolve(message.result);
          return;
        }

        reject(new Error(message.error || 'Plugin execution failed'));
      });

      child.once('error', (error) => {
        clearTimeout(timer);
        child.kill();
        reject(error);
      });

      child.send({
        pluginEntry: entryPath,
        input,
      });
    });
  }

  private async loadLegacyPlugin(fullPath: string) {
    const fileUrl = `${pathToFileURL(fullPath).href}?t=${Date.now()}`;
    const plugin = await import(fileUrl);
    const manifest = plugin.manifest || plugin.default?.manifest;

    if (!manifest) {
      throw new Error('Plugin manifest not found');
    }

    return {
      manifest,
      entryPath: fullPath,
      source: fullPath,
      displayName: path.basename(fullPath),
      id: manifest.id,
    } satisfies PluginModuleInfo;
  }

  private async loadPackagePlugin(pluginDir: string) {
    const packageJsonPath = path.join(pluginDir, 'package.json');
    const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf-8')) as {
      name?: string;
      main?: string;
      ['agt-os-plugin']?: string | { entry?: string };
    };

    const pluginConfig = packageJson['agt-os-plugin'];
    if (!pluginConfig) {
      throw new Error('Missing "agt-os-plugin" entry in package.json');
    }

    const relativeEntry = typeof pluginConfig === 'string'
      ? pluginConfig
      : pluginConfig.entry || packageJson.main;

    if (!relativeEntry) {
      throw new Error('Plugin package does not define an entry file');
    }

    const entryPath = path.resolve(pluginDir, relativeEntry);
    const pluginModule = await import(`${pathToFileURL(entryPath).href}?t=${Date.now()}`);
    const manifest = pluginModule.manifest || pluginModule.default?.manifest;

    if (!manifest) {
      throw new Error('Plugin manifest not found');
    }

    return {
      manifest,
      entryPath,
      source: packageJson.name || pluginDir,
      displayName: packageJson.name || path.basename(pluginDir),
      id: manifest.id,
    } satisfies PluginModuleInfo;
  }

  private async loadPluginModule(fullPath: string, isDirectory: boolean) {
    if (isDirectory) {
      return this.loadPackagePlugin(fullPath);
    }

    return this.loadLegacyPlugin(fullPath);
  }

  async loadPlugins() {
    if (!fs.existsSync(this.pluginsPath)) {
      fs.mkdirSync(this.pluginsPath, { recursive: true });
    }

    const files = fs.readdirSync(this.pluginsPath);
    const state = this.readState();
    this.tools = [];
    this.toolDefinitions = [];
    this.pluginRecords = [];

    for (const file of files) {
      const fullPath = path.resolve(this.pluginsPath, file);
      const stats = fs.statSync(fullPath);
      const isPluginFile = stats.isFile() && (file.endsWith('.js') || file.endsWith('.ts'));
      const isPluginPackage = stats.isDirectory() && fs.existsSync(path.join(fullPath, 'package.json'));

      if (isPluginFile || isPluginPackage) {
        const enabled = state[file]?.enabled !== false;

        if (!enabled) {
          this.pluginRecords.push({
            id: path.basename(file, path.extname(file)),
            displayName: path.basename(fullPath),
            sourcePath: fullPath,
            kind: isPluginPackage ? 'package' : 'legacy',
            enabled: false,
            status: 'loaded',
            tools: [],
          });
          continue;
        }

        try {
          const pluginModule = await this.loadPluginModule(fullPath, isPluginPackage);
          const dynamicTool = tool(
            async (input) => this.executeIsolatedPlugin(pluginModule.entryPath, input),
            {
              name: pluginModule.manifest.id,
              description: pluginModule.manifest.description,
              schema: z.object(pluginModule.manifest.schema),
            }
          );
          this.tools.push(dynamicTool);
          this.toolDefinitions.push({
            name: pluginModule.manifest.id,
            description: pluginModule.manifest.description,
            source: pluginModule.source,
            type: 'plugin',
            status: 'loaded',
          });
          this.pluginRecords.push({
            id: pluginModule.id,
            displayName: pluginModule.displayName,
            sourcePath: fullPath,
            entryPath: pluginModule.entryPath,
            kind: isPluginPackage ? 'package' : 'legacy',
            enabled: true,
            status: 'loaded',
            tools: [pluginModule.manifest.id],
          });
        } catch (err) {
          console.error(`Failed to load plugin ${file}:`, err);
          this.toolDefinitions.push({
            name: path.basename(file, path.extname(file)),
            description: 'Plugin failed to load.',
            source: fullPath,
            type: 'plugin',
            status: 'error',
            error: err instanceof Error ? err.message : String(err),
          });
          this.pluginRecords.push({
            id: path.basename(file, path.extname(file)),
            displayName: path.basename(fullPath),
            sourcePath: fullPath,
            kind: isPluginPackage ? 'package' : 'legacy',
            enabled: true,
            status: 'error',
            error: err instanceof Error ? err.message : String(err),
            tools: [],
          });
        }
      }
    }
  }

  importLocalPackage(sourceDir: string) {
    if (!fs.existsSync(sourceDir) || !fs.statSync(sourceDir).isDirectory()) {
      throw new Error('Plugin source must be a directory');
    }

    const packageJsonPath = path.join(sourceDir, 'package.json');
    if (!fs.existsSync(packageJsonPath)) {
      throw new Error('Selected directory does not contain a package.json');
    }

    const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf-8')) as {
      name?: string;
      ['agt-os-plugin']?: string | { entry?: string };
    };

    if (!packageJson['agt-os-plugin']) {
      throw new Error('Selected package is not an agt-os plugin');
    }

    const safeName = (packageJson.name || path.basename(sourceDir))
      .replace(/[^\w.-]+/g, '-')
      .replace(/^-+|-+$/g, '');
    const targetDir = path.join(this.pluginsPath, safeName);

    if (fs.existsSync(targetDir)) {
      throw new Error(`Plugin "${safeName}" already exists in the plugins directory`);
    }

    fs.mkdirSync(this.pluginsPath, { recursive: true });
    fs.cpSync(sourceDir, targetDir, { recursive: true });

    return targetDir;
  }

  setPluginEnabled(sourcePath: string, enabled: boolean) {
    const state = this.readState();
    const key = path.basename(sourcePath);
    state[key] = {
      ...(state[key] || {}),
      enabled,
    };
    this.writeState(state);
  }

  removePlugin(sourcePath: string) {
    if (!fs.existsSync(sourcePath)) {
      throw new Error('Plugin path does not exist');
    }

    const state = this.readState();
    delete state[path.basename(sourcePath)];
    this.writeState(state);

    const stats = fs.statSync(sourcePath);
    if (stats.isDirectory()) {
      fs.rmSync(sourcePath, { recursive: true, force: true });
    } else {
      fs.rmSync(sourcePath, { force: true });
    }
  }

  getTools() {
    return this.tools;
  }

  getToolDefinitions() {
    return this.toolDefinitions;
  }

  getPluginRecords() {
    return this.pluginRecords;
  }
}
