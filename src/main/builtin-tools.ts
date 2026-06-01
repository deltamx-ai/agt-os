import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { tool, type StructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { assertToolPathAccess } from './tool-permissions';
import { getCurrentAgentSessionId, getCurrentTaskRunId } from './agent-runtime';
import {
  queuePendingChange,
  recordVerifyResult,
  recordRequirement,
  recordQualityLog,
  recordBugPattern,
  createKnowledgeBase,
  addDocumentToKB,
} from './workbench-state';
import { getDb } from './db';
import { bugPatterns, documentChunks, documents, knowledgeBases, requirements } from '../shared/schema';
import { eq, like, or, sql } from 'drizzle-orm';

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

  const manageRequirements = tool(
    async ({ action, title, content, acceptanceCriteria }) => {
      const sessionId = getCurrentAgentSessionId();
      const db = getDb();

      if (action === 'create') {
        const record = recordRequirement({
          sessionId,
          title: title!,
          content: content!,
          acceptanceCriteria: acceptanceCriteria || [],
        });
        return JSON.stringify({ tool: 'manage_requirements', action, status: 'created', id: record.id });
      }

      const results = db.select().from(requirements).where(eq(requirements.sessionId, sessionId!)).all();
      return JSON.stringify({ tool: 'manage_requirements', action: 'list', results });
    },
    {
      name: 'manage_requirements',
      description: 'Create or list User Stories and Acceptance Criteria (AC). Use this to align development with BA requirements.',
      schema: z.object({
        action: z.enum(['create', 'list']).default('list'),
        title: z.string().optional().describe('Title of the User Story'),
        content: z.string().optional().describe('Full description of the requirement'),
        acceptanceCriteria: z.array(z.string()).optional().describe('List of ACs (Given-When-Then)'),
      }),
    }
  );

  const auditCode = tool(
    async ({ issueType, description, suggestion, fileCtx }) => {
      const sessionId = getCurrentAgentSessionId();
      const taskRunId = getCurrentTaskRunId();

      const record = recordQualityLog({
        sessionId,
        taskRunId,
        fileCtx: fileCtx || null,
        issueType,
        description,
        suggestion: suggestion || null,
      });

      return JSON.stringify({ tool: 'audit_code', status: 'recorded', id: record.id });
    },
    {
      name: 'audit_code',
      description: 'Log a quality audit finding. Use this to record bugs, logic gaps, or security risks found during code review.',
      schema: z.object({
        issueType: z.enum(['logic_gap', 'security', 'edge_case', 'convention', 'bug']).describe('Type of the issue'),
        description: z.string().describe('Detailed description of what is wrong'),
        suggestion: z.string().optional().describe('How to fix the issue'),
        fileCtx: z.string().optional().describe('The file path or code context related to the issue'),
      }),
    }
  );

  const manageBugPatterns = tool(
    async ({ action, query, pattern, solution, category }) => {
      const db = getDb();

      if (action === 'record') {
        const record = recordBugPattern({
          pattern: pattern!,
          solution: solution!,
          category: category || 'general',
        });
        return JSON.stringify({ tool: 'manage_bug_patterns', action, status: 'recorded', id: record.id });
      }

      const results = db.select().from(bugPatterns)
        .where(
          or(
            like(bugPatterns.pattern, `%${query}%`),
            like(bugPatterns.category, `%${query}%`)
          )
        ).all();

      return JSON.stringify({ tool: 'manage_bug_patterns', action: 'search', results });
    },
    {
      name: 'manage_bug_patterns',
      description: 'Record a new bug pattern or search for existing ones. Use this to avoid repeating historical mistakes.',
      schema: z.object({
        action: z.enum(['record', 'search']).default('search'),
        query: z.string().optional().describe('Keyword to search for in patterns'),
        pattern: z.string().optional().describe('Description of the bug pattern to record'),
        solution: z.string().optional().describe('The best practice or fix for this pattern'),
        category: z.string().optional().describe('Category (e.g., concurrency, react, database)'),
      }),
    }
  );

  const manageKnowledgeBase = tool(
    async ({ action, name, description, targetPath, kbId }) => {
      const db = getDb();

      if (action === 'create') {
        const record = createKnowledgeBase({ name: name!, description });
        return JSON.stringify({ tool: 'manage_knowledge_base', action, status: 'created', id: record.id });
      }

      if (action === 'ingest') {
        const access = await assertToolPathAccess('read_workspace', targetPath!);
        const content = fs.readFileSync(access.resolvedPath, 'utf-8');
        const docId = addDocumentToKB(kbId!, path.basename(targetPath!), targetPath!, content);
        return JSON.stringify({ tool: 'manage_knowledge_base', action, status: 'ingested', docId });
      }

      const results = db.select().from(knowledgeBases).all();
      return JSON.stringify({ tool: 'manage_knowledge_base', action: 'list', results });
    },
    {
      name: 'manage_knowledge_base',
      description: 'Manage the knowledge base. Use this to create containers or ingest files/documentation.',
      schema: z.object({
        action: z.enum(['create', 'list', 'ingest']).default('list'),
        name: z.string().optional().describe('Name of the knowledge base'),
        description: z.string().optional().describe('Brief description'),
        kbId: z.string().optional().describe('Target KB ID for ingestion'),
        targetPath: z.string().optional().describe('Local file path to ingest'),
      }),
    }
  );

  const queryKnowledgeBase = tool(
    async ({ kbId, query, limit }) => {
      const db = getDb();
      const maxResults = limit || 5;

      // Join chunks with documents to get context
      const results = db.select({
        content: documentChunks.content,
        fileName: documents.fileName,
      })
      .from(documentChunks)
      .innerJoin(documents, eq(documentChunks.docId, documents.id))
      .where(
        or(
          eq(documents.kbId, kbId),
          like(documentChunks.content, `%${query}%`)
        )
      )
      .limit(maxResults)
      .all();

      return JSON.stringify({ tool: 'query_knowledge_base', query, results });
    },
    {
      name: 'query_knowledge_base',
      description: 'Search the knowledge base for relevant information. Use this to find documentation, architecture rules, or examples.',
      schema: z.object({
        kbId: z.string().describe('The knowledge base ID to search within'),
        query: z.string().describe('Search query'),
        limit: z.number().optional().default(5).describe('Max results to return'),
      }),
    }
  );

  return [
    searchWorkspace,
    readWorkspace,
    editWorkspace,
    verifyWorkspace,
    manageRequirements,
    auditCode,
    manageBugPatterns,
    manageKnowledgeBase,
    queryKnowledgeBase,
  ];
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
    {
      name: 'manage_requirements',
      description: 'Create or list User Stories and Acceptance Criteria (AC).',
      source: 'builtin:requirements',
      type: 'builtin',
      status: 'loaded',
    },
    {
      name: 'audit_code',
      description: 'Log a quality audit finding during review.',
      source: 'builtin:audit',
      type: 'builtin',
      status: 'loaded',
    },
    {
      name: 'manage_bug_patterns',
      description: 'Record or search historical bug patterns.',
      source: 'builtin:bug_patterns',
      type: 'builtin',
      status: 'loaded',
    },
    {
      name: 'manage_knowledge_base',
      description: 'Create or ingest knowledge base documents.',
      source: 'builtin:kb_manage',
      type: 'builtin',
      status: 'loaded',
    },
    {
      name: 'query_knowledge_base',
      description: 'Query the knowledge base for documentation.',
      source: 'builtin:kb_query',
      type: 'builtin',
      status: 'loaded',
    },
  ];
}
