import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
import { tool, StructuredTool } from "@langchain/core/tools";
import { z } from "zod";
import type { ToolDefinition } from './builtin-tools';

export class PluginLoader {
  private pluginsPath: string;
  private tools: StructuredTool[] = [];
  private toolDefinitions: ToolDefinition[] = [];

  constructor(pluginsPath: string) {
    this.pluginsPath = pluginsPath;
  }

  async loadPlugins() {
    if (!fs.existsSync(this.pluginsPath)) {
      fs.mkdirSync(this.pluginsPath, { recursive: true });
    }

    const files = fs.readdirSync(this.pluginsPath);
    this.tools = [];
    this.toolDefinitions = [];

    for (const file of files) {
      if (file.endsWith('.js') || file.endsWith('.ts')) {
        const fullPath = path.resolve(this.pluginsPath, file);
        try {
          const fileUrl = `${pathToFileURL(fullPath).href}?t=${Date.now()}`;
          const plugin = await import(fileUrl);
          const manifest = plugin.manifest || plugin.default?.manifest;
          const execute = plugin.execute || plugin.default?.execute;

          if (manifest && typeof execute === 'function') {
            const dynamicTool = tool(
              async (input) => execute(input),
              {
                name: manifest.id,
                description: manifest.description,
                schema: z.object(manifest.schema),
              }
            );
            this.tools.push(dynamicTool);
            this.toolDefinitions.push({
              name: manifest.id,
              description: manifest.description,
              source: fullPath,
              type: 'plugin',
              status: 'loaded',
            });
          }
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
        }
      }
    }
  }

  getTools() {
    return this.tools;
  }

  getToolDefinitions() {
    return this.toolDefinitions;
  }
}
