import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { tool, type StructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { assertToolPathAccess } from './tool-permissions';
import { getCurrentAgentSessionId, getCurrentTaskRunId } from './agent-runtime';
import { queuePendingChange, recordVerifyResult } from './workbench-state';

const execFileAsync = promisify(execFile);
const WORKSPACE_ROOT = process.cwd();
const MAX_FILE_SIZE = 64 * 1024;
const MAX_SEARCH_RESULTS = 20;
const VERIFY_TIMEOUT_MS = 60_000;

export interface ToolDefinition {
  name: string;
  description: string;
  source: string;
  type: 'builtin' | 'plugin';
  status: 'loaded' | 'error';
  error?: string;
}

function toWorkspaceRelative(targetPath: string) {
  const relative = path.relative(WORKSPACE_ROOT, targetPath);
  return relative || '.';
}

function isTextFile(filePath: string) {
  const extension = path.extname(filePath).toLowerCase();
  const binaryExtensions = new Set([
    '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.pdf', '.zip', '.gz', '.tar',
    '.jar', '.woff', '.woff2', '.ttf', '.eot', '.mp3', '.mp4', '.mov', '.avi',
    '.db', '.sqlite', '.so', '.dll', '.exe',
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
    } else if (entry.isFile() && isTextFile(fullPath)) {
      results.push(fullPath);
    }
  }
}

function detectPackageManager() {
  if (fs.existsSync(path.join(WORKSPACE_ROOT, 'pnpm-lock.yaml'))) return 'pnpm';
  if (fs.existsSync(path.join(WORKSPACE_ROOT, 'yarn.lock'))) return 'yarn';
  return 'npm';
}

function detectVerifyCommand(action: 'build' | 'lint' | 'test') {
  const packageManager = detectPackageManager();
  if (packageManager === 'yarn') {
    return { command: 'yarn', args: [action] };
  }

  return { command: packageManager, args: ['run', action] };
}

export function createBuiltinTools(): StructuredTool[] {
  const searchWorkspace = tool(
    async ({ query, targetPath }) => {
      const access = await assertToolPathAccess('search_workspace', targetPath);
      const files: string[] = [];
      const stats = fs.statSync(access.resolvedPath);

      if (stats.isDirectory()) {
        collectFiles(access.resolvedPath, files);
      } else if (stats.isFile() && isTextFile(access.resolvedPath)) {
        files.push(access.resolvedPath);
      }

      const normalizedQuery = query.toLowerCase();
      const matches: Array<{ path: string; line: number; snippet: string }> = [];

      for (const filePath of files) {
        if (matches.length >= MAX_SEARCH_RESULTS) break;
        const fileStats = fs.statSync(filePath);
        if (fileStats.size > MAX_FILE_SIZE) continue;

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
        tool: 'search_workspace',
        approval: access.approval,
        query,
        searchedPath: toWorkspaceRelative(access.resolvedPath),
        results: matches,
      });
    },
    {
      name: 'search_workspace',
      description: 'Search text across workspace files and return matching paths and lines.',
      schema: z.object({
        query: z.string().min(1).describe('Text to search for'),
        targetPath: z.string().default('.').describe('Workspace-relative file or directory path'),
      }),
    }
  );

  const readWorkspace = tool(
    async ({ targetPath, depth }) => {
      const access = await assertToolPathAccess('read_workspace', targetPath);
      const stats = fs.statSync(access.resolvedPath);

      if (stats.isFile()) {
        if (stats.size > MAX_FILE_SIZE) {
          return JSON.stringify({
            tool: 'read_workspace',
            approval: access.approval,
            path: toWorkspaceRelative(access.resolvedPath),
            type: 'file',
            size: stats.size,
            preview: 'File is too large to preview safely.',
          });
        }

        const content = fs.readFileSync(access.resolvedPath, 'utf-8');
        return JSON.stringify({
          tool: 'read_workspace',
          approval: access.approval,
          path: toWorkspaceRelative(access.resolvedPath),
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
        tool: 'read_workspace',
        approval: access.approval,
        path: toWorkspaceRelative(access.resolvedPath),
        type: 'directory',
        entries: listDirectory(access.resolvedPath, 0),
      });
    },
    {
      name: 'read_workspace',
      description: 'Read a workspace file or inspect a directory tree.',
      schema: z.object({
        targetPath: z.string().default('.').describe('Workspace-relative file or directory path'),
        depth: z.number().int().min(0).max(4).default(1).describe('Directory traversal depth'),
      }),
    }
  );

  const editWorkspace = tool(
    async ({ targetPath, mode, content, findText, replaceText }) => {
      const access = await assertToolPathAccess('edit_workspace', targetPath);
      const currentContent = fs.existsSync(access.resolvedPath) ? fs.readFileSync(access.resolvedPath, 'utf-8') : '';
      let nextContent = currentContent;

      if (mode === 'replace') {
        if (!findText) {
          throw new Error('findText is required when mode is "replace"');
        }

        if (!currentContent.includes(findText)) {
          throw new Error(`Text not found in ${targetPath}`);
        }

        nextContent = currentContent.replace(findText, replaceText ?? '');
      } else if (mode === 'append') {
        nextContent = `${currentContent}${content ?? ''}`;
      } else {
        nextContent = content ?? '';
      }

      const sessionId = getCurrentAgentSessionId();
      if (!sessionId) {
        throw new Error('No active session for workspace edit');
      }

      const pendingChange = queuePendingChange({
        sessionId,
        taskRunId: getCurrentTaskRunId(),
        toolName: 'edit_workspace',
        targetPath: access.resolvedPath,
        originalContent: currentContent,
        nextContent,
      });

      return JSON.stringify({
        tool: 'edit_workspace',
        approval: access.approval,
        path: toWorkspaceRelative(access.resolvedPath),
        mode,
        bytesWritten: Buffer.byteLength(nextContent, 'utf-8'),
        pendingChangeId: pendingChange.id,
        status: 'pending_review',
      });
    },
    {
      name: 'edit_workspace',
      description: 'Create or edit a workspace file by overwrite, append, or find/replace.',
      schema: z.object({
        targetPath: z.string().describe('Workspace-relative file path'),
        mode: z.enum(['overwrite', 'append', 'replace']).default('replace'),
        content: z.string().optional().describe('Content for overwrite or append operations'),
        findText: z.string().optional().describe('Existing text to replace'),
        replaceText: z.string().optional().describe('Replacement text for replace mode'),
      }),
    }
  );

  const verifyWorkspace = tool(
    async ({ action }) => {
      const access = await assertToolPathAccess('verify_workspace', '.');
      const { command, args } = detectVerifyCommand(action);
      const sessionId = getCurrentAgentSessionId();
      if (!sessionId) {
        throw new Error('No active session for workspace verify');
      }
      const commandText = [command, ...args].join(' ');

      try {
        const { stdout, stderr } = await execFileAsync(command, args, {
          cwd: WORKSPACE_ROOT,
          timeout: VERIFY_TIMEOUT_MS,
          maxBuffer: 1024 * 1024,
        });

        recordVerifyResult({
          sessionId,
          taskRunId: getCurrentTaskRunId(),
          action,
          command: commandText,
          success: true,
          stdout: stdout.trim(),
          stderr: stderr.trim(),
        });

        return JSON.stringify({
          tool: 'verify_workspace',
          approval: access.approval,
          action,
          command: commandText,
          success: true,
          stdout: stdout.trim(),
          stderr: stderr.trim(),
        });
      } catch (error: unknown) {
        const executionError = error as {
          stdout?: string;
          stderr?: string;
          message?: string;
        };

        const stdout = executionError.stdout?.trim() || '';
        const stderr = executionError.stderr?.trim() || executionError.message || 'Command failed';
        recordVerifyResult({
          sessionId,
          taskRunId: getCurrentTaskRunId(),
          action,
          command: commandText,
          success: false,
          stdout,
          stderr,
        });

        return JSON.stringify({
          tool: 'verify_workspace',
          approval: access.approval,
          action,
          command: commandText,
          success: false,
          stdout,
          stderr,
        });
      }
    },
    {
      name: 'verify_workspace',
      description: 'Run a workspace verification command such as build, lint, or test.',
      schema: z.object({
        action: z.enum(['build', 'lint', 'test']).describe('Verification command to run'),
      }),
    }
  );

  return [searchWorkspace, readWorkspace, editWorkspace, verifyWorkspace];
}

export function getBuiltinToolDefinitions(): ToolDefinition[] {
  return [
    {
      name: 'search_workspace',
      description: 'Search text across workspace files and return matching paths and lines.',
      source: 'builtin:search',
      type: 'builtin',
      status: 'loaded',
    },
    {
      name: 'read_workspace',
      description: 'Read a workspace file or inspect a directory tree.',
      source: 'builtin:read',
      type: 'builtin',
      status: 'loaded',
    },
    {
      name: 'edit_workspace',
      description: 'Create or edit a workspace file by overwrite, append, or find/replace.',
      source: 'builtin:edit',
      type: 'builtin',
      status: 'loaded',
    },
    {
      name: 'verify_workspace',
      description: 'Run a workspace verification command such as build, lint, or test.',
      source: 'builtin:verify',
      type: 'builtin',
      status: 'loaded',
    },
  ];
}
