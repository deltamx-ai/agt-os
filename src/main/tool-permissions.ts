import path from 'path';
import { desc, eq } from 'drizzle-orm';
import { getDb } from './db';
import { approvalLogs, toolPermissions } from '../shared/schema';
import { getCurrentAgentSessionId, getCurrentTaskRunId } from './agent-runtime';
import { createApprovalRequest, resolveApprovalRequest } from './workbench-state';

const WORKSPACE_ROOT = process.cwd();
const sessionApprovals = new Set<string>();
const pendingApprovals = new Map<string, (decision: ApprovalDecision) => void>();
let approvalNotifier: ((payload: { sessionId: string | null; requestId: string }) => void) | null = null;

type ApprovalDecision = 'denied' | 'allow_once' | 'allow_session' | 'allow_always';

function resolveWorkspacePath(targetPath: string) {
  const resolved = path.resolve(WORKSPACE_ROOT, targetPath || '.');
  const relative = path.relative(WORKSPACE_ROOT, resolved);

  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error('Path is outside the workspace root');
  }

  return resolved;
}

export function ensureDefaultToolPermissions() {
  const db = getDb();
  const deprecatedToolNames = ['browse_files', 'search_code'];
  const defaults = [
    { toolName: 'search_workspace', allowedPath: '.', requiresApproval: false },
    { toolName: 'read_workspace', allowedPath: '.', requiresApproval: false },
    { toolName: 'edit_workspace', allowedPath: '.', requiresApproval: true },
    { toolName: 'verify_workspace', allowedPath: '.', requiresApproval: true },
  ];

  for (const toolName of deprecatedToolNames) {
    db.delete(toolPermissions).where(eq(toolPermissions.toolName, toolName)).run();
  }

  for (const permission of defaults) {
    const existing = db
      .select()
      .from(toolPermissions)
      .where(eq(toolPermissions.toolName, permission.toolName))
      .get();

    if (!existing) {
      db.insert(toolPermissions).values({
        id: crypto.randomUUID(),
        toolName: permission.toolName,
        allowedPath: permission.allowedPath,
        requiresApproval: permission.requiresApproval,
        createdAt: new Date(),
      }).run();
    }
  }
}

function getSessionApprovalKey(toolName: string, allowedPath: string) {
  return `${toolName}:${allowedPath}`;
}

async function requestToolApproval(toolName: string, targetPath: string) {
  const sessionId = getCurrentAgentSessionId();
  const request = createApprovalRequest({
    sessionId,
    taskRunId: getCurrentTaskRunId(),
    toolName,
    targetPath: targetPath || '.',
    allowedPath: targetPath || '.',
  });

  approvalNotifier?.({ sessionId, requestId: request.id });

  return new Promise<ApprovalDecision>((resolve) => {
    pendingApprovals.set(request.id, resolve);
  });
}

function logApprovalDecision(toolName: string, targetPath: string, decision: ApprovalDecision) {
  const db = getDb();
  db.insert(approvalLogs).values({
    id: crypto.randomUUID(),
    toolName,
    targetPath: targetPath || '.',
    decision,
    createdAt: new Date(),
  }).run();
}

export async function assertToolPathAccess(toolName: string, targetPath: string) {
  const db = getDb();
  const permission = db
    .select()
    .from(toolPermissions)
    .where(eq(toolPermissions.toolName, toolName))
    .get();

  if (!permission) {
    throw new Error(`No permission policy configured for tool "${toolName}"`);
  }

  const requestedPath = resolveWorkspacePath(targetPath);
  const allowedPath = permission.allowedPath || '.';
  const allowedRoot = resolveWorkspacePath(allowedPath);
  const relative = path.relative(allowedRoot, requestedPath);

  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(`Tool "${toolName}" cannot access path outside "${permission.allowedPath || '.'}"`);
  }

  if (permission.requiresApproval) {
    const sessionApprovalKey = getSessionApprovalKey(toolName, allowedPath);

    if (sessionApprovals.has(sessionApprovalKey)) {
      return {
        resolvedPath: requestedPath,
        approval: 'allow_session' as const,
      };
    }

    const decision = await requestToolApproval(toolName, targetPath);
    logApprovalDecision(toolName, targetPath, decision);

    if (decision === 'denied') {
      throw new Error(`Tool "${toolName}" was denied approval for path "${targetPath || '.'}"`);
    }

    if (decision === 'allow_session') {
      sessionApprovals.add(sessionApprovalKey);
    }

    if (decision === 'allow_always') {
      updateToolPermission(toolName, {
        allowedPath,
        requiresApproval: false,
      });
    }

    return {
      resolvedPath: requestedPath,
      approval: decision,
    };
  }

  return {
    resolvedPath: requestedPath,
    approval: 'not_required' as const,
  };
}

export function registerApprovalNotifier(notifier: (payload: { sessionId: string | null; requestId: string }) => void) {
  approvalNotifier = notifier;
}

export function resolveToolApproval(requestId: string, decision: ApprovalDecision) {
  const resolver = pendingApprovals.get(requestId);
  if (!resolver) {
    throw new Error('Approval request is no longer pending');
  }

  pendingApprovals.delete(requestId);
  resolveApprovalRequest(requestId, decision);
  resolver(decision);
}

export function listToolPermissions() {
  const db = getDb();
  return db.select().from(toolPermissions).all();
}

export function updateToolPermission(toolName: string, data: {
  allowedPath: string;
  requiresApproval: boolean;
}) {
  const db = getDb();
  const existing = db
    .select()
    .from(toolPermissions)
    .where(eq(toolPermissions.toolName, toolName))
    .get();

  if (!existing) {
    throw new Error(`No permission policy configured for tool "${toolName}"`);
  }

  resolveWorkspacePath(data.allowedPath || '.');

  db.update(toolPermissions)
    .set({
      allowedPath: data.allowedPath || '.',
      requiresApproval: data.requiresApproval,
    })
    .where(eq(toolPermissions.toolName, toolName))
    .run();

  return db
    .select()
    .from(toolPermissions)
    .where(eq(toolPermissions.toolName, toolName))
    .get();
}

export function listApprovalLogs(limit = 20) {
  const db = getDb();
  return db
    .select()
    .from(approvalLogs)
    .orderBy(desc(approvalLogs.createdAt))
    .limit(limit)
    .all();
}
