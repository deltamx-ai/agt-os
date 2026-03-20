import fs from 'fs';
import path from 'path';
import { tool, type StructuredTool } from '@langchain/core/tools';
import { z } from 'zod';

const WORKSPACE_ROOT = process.cwd();
const MAX_FILE_SIZE = 64 * 1024;
const MAX_SEARCH_RESULTS = 20;

function resolveWorkspacePath(targetPath: string) {
  const resolved = path.resolve(WORKSPACE_ROOT, targetPath || '.');
  const relative = path.relative(WORKSPACE_ROOT, resolved);

  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error('Path is outside the workspace root');
  }

  return resolved;
}

function toWorkspaceRelative(targetPath: string) {
  const relative = path.relative(WORKSPACE_ROOT, targetPath);
  return relative || '.';
}

function isTextFile(filePath: string) {
  const extension = path.extname(filePath).toLowerCase();
  const binaryExtensions = new Set([
    '.png',
    '.jpg',
    '.jpeg',
    '.gif',
    '.webp',
    '.ico',
    '.pdf',
    '.zip',
    '.gz',
    '.tar',
    '.jar',
    '.woff',
    '.woff2',
    '.ttf',
    '.eot',
    '.mp3',
    '.mp4',
    '.mov',
    '.avi',
    '.db',
    '.sqlite',
    '.so',
    '.dll',
    '.exe',
  ]);

  return !binaryExtensions.has(extension);
}

function collectFiles(startPath: string, results: string[]) {
  const entries = fs.readdirSync(startPath, { withFileTypes: true });

  for (const entry of entries) {
    if (entry.name === '.git' || entry.name === 'node_modules' || entry.name === 'out') {
      continue;
    }

    const fullPath = path.join(startPath, entry.name);

    if (entry.isDirectory()) {
      collectFiles(fullPath, results);
      continue;
    }

    if (entry.isFile() && isTextFile(fullPath)) {
      results.push(fullPath);
    }
  }
}

export function createBuiltinTools(): StructuredTool[] {
  const browseFiles = tool(
    async ({ targetPath, depth }) => {
      const resolvedPath = resolveWorkspacePath(targetPath);
      const stats = fs.statSync(resolvedPath);

      if (stats.isFile()) {
        if (stats.size > MAX_FILE_SIZE) {
          return JSON.stringify({
            path: toWorkspaceRelative(resolvedPath),
            type: 'file',
            size: stats.size,
            preview: 'File is too large to preview safely.',
          });
        }

        const content = fs.readFileSync(resolvedPath, 'utf-8');
        return JSON.stringify({
          path: toWorkspaceRelative(resolvedPath),
          type: 'file',
          size: stats.size,
          content,
        });
      }

      const maxDepth = Math.max(0, Math.min(depth, 4));

      function listDirectory(currentPath: string, currentDepth: number): unknown[] {
        const entries = fs.readdirSync(currentPath, { withFileTypes: true });

        return entries
          .filter((entry) => entry.name !== '.git' && entry.name !== 'node_modules')
          .slice(0, 200)
          .map((entry) => {
            const fullPath = path.join(currentPath, entry.name);
            const relativePath = toWorkspaceRelative(fullPath);

            if (entry.isDirectory() && currentDepth < maxDepth) {
              return {
                name: entry.name,
                path: relativePath,
                type: 'directory',
                children: listDirectory(fullPath, currentDepth + 1),
              };
            }

            return {
              name: entry.name,
              path: relativePath,
              type: entry.isDirectory() ? 'directory' : 'file',
            };
          });
      }

      return JSON.stringify({
        path: toWorkspaceRelative(resolvedPath),
        type: 'directory',
        entries: listDirectory(resolvedPath, 0),
      });
    },
    {
      name: 'browse_files',
      description: 'Browse directories or read a file inside the current workspace.',
      schema: z.object({
        targetPath: z.string().default('.').describe('Workspace-relative file or directory path'),
        depth: z.number().int().min(0).max(4).default(1).describe('Directory traversal depth'),
      }),
    }
  );

  const searchCode = tool(
    async ({ query, targetPath }) => {
      const resolvedPath = resolveWorkspacePath(targetPath);
      const files: string[] = [];
      const stats = fs.statSync(resolvedPath);

      if (stats.isDirectory()) {
        collectFiles(resolvedPath, files);
      } else if (stats.isFile() && isTextFile(resolvedPath)) {
        files.push(resolvedPath);
      }

      const normalizedQuery = query.toLowerCase();
      const matches: Array<{
        path: string;
        line: number;
        snippet: string;
      }> = [];

      for (const filePath of files) {
        if (matches.length >= MAX_SEARCH_RESULTS) break;

        const stats = fs.statSync(filePath);
        if (stats.size > MAX_FILE_SIZE) continue;

        const content = fs.readFileSync(filePath, 'utf-8');
        const lines = content.split('\n');

        for (let index = 0; index < lines.length; index += 1) {
          if (lines[index].toLowerCase().includes(normalizedQuery)) {
            matches.push({
              path: toWorkspaceRelative(filePath),
              line: index + 1,
              snippet: lines[index].trim(),
            });
          }

          if (matches.length >= MAX_SEARCH_RESULTS) break;
        }
      }

      return JSON.stringify({
        query,
        searchedPath: toWorkspaceRelative(resolvedPath),
        results: matches,
      });
    },
    {
      name: 'search_code',
      description: 'Search text across files in the current workspace and return matching lines.',
      schema: z.object({
        query: z.string().min(1).describe('Text to search for'),
        targetPath: z.string().default('.').describe('Workspace-relative file or directory path'),
      }),
    }
  );

  return [browseFiles, searchCode];
}
