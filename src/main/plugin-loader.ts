import fs from 'fs';
import os from 'os';
import path from 'path';
import { fork } from 'child_process';
import { execFileSync } from 'child_process';
import { pathToFileURL } from 'url';
import { tool, StructuredTool } from "@langchain/core/tools";
import { z } from "zod";
import type { ToolDefinition } from './builtin-tools';

const PLUGIN_TIMEOUT_MS = 15_000;
const PLUGIN_ID_PATTERN = /^[a-z0-9][a-z0-9._-]*$/i;
const PLUGIN_RESULT_MAX_BYTES = 128 * 1024;

export interface PluginRecord {
  id: string;
  displayName: string;
  sourcePath: string;
  entryPath?: string;
  kind: 'package' | 'legacy';
  packageName?: string;
  version?: string;
  description?: string;
  apiVersion?: string;
  enabled: boolean;
  status: 'loaded' | 'error';
  error?: string;
  warnings?: string[];
  tools: string[];
}

interface PluginModuleInfo {
  id: string;
  displayName: string;
  packageName?: string;
  version?: string;
  description?: string;
  apiVersion?: string;
  warnings: string[];
  manifest: {
    id: string;
    description: string;
    schema: Record<string, z.ZodTypeAny>;
  };
  entryPath: string;
  source: string;
}

type HostToolExecutor = (toolName: string, input: unknown) => Promise<unknown>;

type PluginRunnerMessage =
  | { type: 'result'; ok: true; result: unknown }
  | { type: 'result'; ok: false; error?: string }
  | { type: 'tool-call'; requestId: string; toolName: string; input: unknown };

export class PluginLoader {
  private pluginsPath: string;
  private tools: StructuredTool[] = [];
  private toolDefinitions: ToolDefinition[] = [];
  private pluginRecords: PluginRecord[] = [];
  private hostToolExecutor?: HostToolExecutor;

  constructor(pluginsPath: string) {
    this.pluginsPath = pluginsPath;
  }

  setHostToolExecutor(executor: HostToolExecutor) {
    this.hostToolExecutor = executor;
  }

  private validatePluginPackage(sourceDir: string) {
    if (!fs.existsSync(sourceDir) || !fs.statSync(sourceDir).isDirectory()) {
      throw new Error('Plugin source must be a directory');
    }

    const packageJsonPath = path.join(sourceDir, 'package.json');
    if (!fs.existsSync(packageJsonPath)) {
      throw new Error('Selected source does not contain a package.json');
    }

    const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf-8')) as {
      name?: string;
      ['agt-os-plugin']?: string | { entry?: string };
    };

    if (!packageJson['agt-os-plugin']) {
      throw new Error('Selected package is not an agt-os plugin');
    }

    return packageJson;
  }

  private ensureRelativeChildPath(rootDir: string, relativePath: string, label: string) {
    const resolvedPath = path.resolve(rootDir, relativePath);
    const relative = path.relative(rootDir, resolvedPath);

    if (relative.startsWith('..') || path.isAbsolute(relative)) {
      throw new Error(`${label} must stay within the plugin package`);
    }

    return resolvedPath;
  }

  private validateManifest(
    manifest: unknown,
    packageJson?: {
      name?: string;
      version?: string;
      description?: string;
      ['agt-os-plugin']?: string | { entry?: string; apiVersion?: string };
    }
  ) {
    if (!manifest || typeof manifest !== 'object') {
      throw new Error('Plugin manifest must be an object');
    }

    const candidate = manifest as {
      id?: unknown;
      description?: unknown;
      schema?: unknown;
    };

    if (typeof candidate.id !== 'string' || candidate.id.trim().length === 0) {
      throw new Error('Plugin manifest must define a non-empty id');
    }

    if (!PLUGIN_ID_PATTERN.test(candidate.id)) {
      throw new Error('Plugin manifest id must match [a-z0-9._-]');
    }

    if (typeof candidate.description !== 'string' || candidate.description.trim().length === 0) {
      throw new Error('Plugin manifest must define a non-empty description');
    }

    if (!candidate.schema || typeof candidate.schema !== 'object' || Array.isArray(candidate.schema)) {
      throw new Error('Plugin manifest schema must be an object');
    }

    const warnings: string[] = [];
    const pluginConfig = packageJson?.['agt-os-plugin'];
    const apiVersion = typeof pluginConfig === 'object' ? pluginConfig.apiVersion : undefined;

    if (packageJson) {
      if (!packageJson.name) {
        throw new Error('Plugin package.json must define a package name');
      }

      if (!packageJson.version) {
        throw new Error('Plugin package.json must define a version');
      }

      if (!packageJson.description) {
        warnings.push('package.json description is missing');
      }

      if (!apiVersion) {
        warnings.push('agt-os-plugin.apiVersion is not declared');
      }
    } else {
      warnings.push('Legacy plugin file does not provide package metadata');
    }

    return {
      manifest: {
        id: candidate.id.trim(),
        description: candidate.description.trim(),
        schema: candidate.schema as Record<string, z.ZodTypeAny>,
      },
      packageName: packageJson?.name,
      version: packageJson?.version,
      description: packageJson?.description || candidate.description.trim(),
      apiVersion,
      warnings,
    };
  }

  private resolveTargetDir(packageName: string, fallbackName: string) {
    const safeName = (packageName || fallbackName)
      .replace(/[^\w.-]+/g, '-')
      .replace(/^-+|-+$/g, '');
    const targetDir = path.join(this.pluginsPath, safeName);

    if (fs.existsSync(targetDir)) {
      throw new Error(`Plugin "${safeName}" already exists in the plugins directory`);
    }

    return targetDir;
  }

  private findExtractedPackageRoot(rootDir: string) {
    const directPackageJson = path.join(rootDir, 'package.json');
    if (fs.existsSync(directPackageJson)) {
      return rootDir;
    }

    const npmPackDir = path.join(rootDir, 'package');
    if (fs.existsSync(path.join(npmPackDir, 'package.json'))) {
      return npmPackDir;
    }

    const firstLevelDirs = fs
      .readdirSync(rootDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => path.join(rootDir, entry.name));

    const packageRoot = firstLevelDirs.find((dir) => fs.existsSync(path.join(dir, 'package.json')));
    if (packageRoot) {
      return packageRoot;
    }

    throw new Error('Archive does not contain a plugin package.json');
  }

  private importArchivePackage(archivePath: string) {
    const listedEntries = execFileSync('tar', ['-tzf', archivePath], { encoding: 'utf-8' })
      .split('\n')
      .map((entry) => entry.trim())
      .filter(Boolean);

    if (listedEntries.length === 0) {
      throw new Error('Plugin archive is empty');
    }

    for (const entry of listedEntries) {
      if (path.isAbsolute(entry)) {
        throw new Error('Plugin archive contains absolute paths');
      }

      const segments = entry.split('/').filter(Boolean);
      if (segments.includes('..')) {
        throw new Error('Plugin archive contains invalid relative paths');
      }
    }

    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agt-os-plugin-'));

    try {
      execFileSync('tar', ['-xzf', archivePath, '-C', tempDir], { stdio: 'ignore' });

      const packageRoot = this.findExtractedPackageRoot(tempDir);
      const packageJson = this.validatePluginPackage(packageRoot);
      const fallbackName = path.basename(archivePath).replace(/\.tar\.gz$|\.tgz$/i, '');
      const targetDir = this.resolveTargetDir(packageJson.name || '', fallbackName);

      fs.mkdirSync(this.pluginsPath, { recursive: true });
      fs.cpSync(packageRoot, targetDir, { recursive: true });

      return targetDir;
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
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
        execArgv: [],
        serialization: 'json',
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
        windowsHide: true,
      });

      const cleanup = () => {
        if (!child.killed) {
          child.kill('SIGKILL');
        }
      };

      const timer = setTimeout(() => {
        cleanup();
        reject(new Error('Plugin execution timed out'));
      }, PLUGIN_TIMEOUT_MS);

      child.on('message', async (message: PluginRunnerMessage) => {
        if (message.type === 'tool-call') {
          if (!this.hostToolExecutor) {
            child.send({
              type: 'tool-response',
              requestId: message.requestId,
              ok: false,
              error: 'Host tool executor is not configured',
            });
            return;
          }

          try {
            const result = await this.hostToolExecutor(message.toolName, message.input);
            child.send({
              type: 'tool-response',
              requestId: message.requestId,
              ok: true,
              result,
            });
          } catch (error) {
            child.send({
              type: 'tool-response',
              requestId: message.requestId,
              ok: false,
              error: error instanceof Error ? error.message : String(error),
            });
          }
          return;
        }

        clearTimeout(timer);
        cleanup();

        if (message.ok) {
          const resultText = JSON.stringify(message.result);
          if (resultText && Buffer.byteLength(resultText, 'utf-8') > PLUGIN_RESULT_MAX_BYTES) {
            reject(new Error('Plugin execution result exceeded size limit'));
            return;
          }
          resolve(message.result);
          return;
        }

        reject(new Error(message.error || 'Plugin execution failed'));
      });

      child.once('error', (error) => {
        clearTimeout(timer);
        cleanup();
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

    const validated = this.validateManifest(manifest);

    return {
      manifest: validated.manifest,
      entryPath: fullPath,
      source: fullPath,
      displayName: path.basename(fullPath),
      packageName: validated.packageName,
      version: validated.version,
      description: validated.description,
      apiVersion: validated.apiVersion,
      warnings: validated.warnings,
      id: validated.manifest.id,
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

    const entryPath = this.ensureRelativeChildPath(pluginDir, relativeEntry, 'Plugin entry');
    if (!fs.existsSync(entryPath) || !fs.statSync(entryPath).isFile()) {
      throw new Error('Plugin entry file does not exist');
    }
    const pluginModule = await import(`${pathToFileURL(entryPath).href}?t=${Date.now()}`);
    const manifest = pluginModule.manifest || pluginModule.default?.manifest;

    if (!manifest) {
      throw new Error('Plugin manifest not found');
    }

    const validated = this.validateManifest(manifest, packageJson);

    return {
      manifest: validated.manifest,
      entryPath,
      source: packageJson.name || pluginDir,
      displayName: packageJson.name || path.basename(pluginDir),
      packageName: validated.packageName,
      version: validated.version,
      description: validated.description,
      apiVersion: validated.apiVersion,
      warnings: validated.warnings,
      id: validated.manifest.id,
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
            packageName: pluginModule.packageName,
            version: pluginModule.version,
            description: pluginModule.description,
            apiVersion: pluginModule.apiVersion,
            enabled: true,
            status: 'loaded',
            warnings: pluginModule.warnings,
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

  importLocalPackage(sourcePath: string) {
    if (!fs.existsSync(sourcePath)) {
      throw new Error('Plugin source does not exist');
    }

    const stats = fs.statSync(sourcePath);
    if (stats.isFile()) {
      if (!sourcePath.endsWith('.tgz') && !sourcePath.endsWith('.tar.gz')) {
        throw new Error('Plugin archive must use a .tgz or .tar.gz extension');
      }

      return this.importArchivePackage(sourcePath);
    }

    const packageJson = this.validatePluginPackage(sourcePath);
    const targetDir = this.resolveTargetDir(packageJson.name || '', path.basename(sourcePath));

    fs.mkdirSync(this.pluginsPath, { recursive: true });
    fs.cpSync(sourcePath, targetDir, { recursive: true });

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
