import fs from 'fs';
import path from 'path';
import { desc, eq } from 'drizzle-orm';
import { getDb } from './db';
import { approvalRequests, bugPatterns, documentChunks, documents, knowledgeBases, pendingChanges, qualityLogs, requirements, sessionWorkbenchStates, taskRuns, verifyResults } from '../shared/schema';

export interface WorkbenchStep {
  id: string;
  label: string;
  status: 'pending' | 'in_progress' | 'completed' | 'error';
}

export interface KnowledgeBaseRecord {
  id: string;
  name: string;
  description: string | null;
  providerId: string | null;
  config: any;
  createdAt: Date;
}

export interface RequirementRecord {
  id: string;
  sessionId: string | null;
  title: string;
  content: string;
  acceptanceCriteria: any;
  status: 'pending' | 'implemented' | 'verified';
  createdAt: Date;
}

export interface QualityLogRecord {
  id: string;
  sessionId: string | null;
  taskRunId: string | null;
  fileCtx: string | null;
  issueType: string;
  description: string;
  suggestion: string | null;
  isFixed: boolean;
  createdAt: Date;
}

export interface BugPatternRecord {
  id: string;
  pattern: string;
  solution: string;
  category: string | null;
  createdAt: Date;
}

export interface WorkbenchSnapshot {
  sessionId: string;
  runStatus: 'idle' | 'running' | 'completed' | 'error';
  currentStep: string | null;
  steps: WorkbenchStep[];
  lastUserMessage: string | null;
  latestTaskRun: {
    id: string;
    status: 'running' | 'completed' | 'error' | 'aborted';
    userMessage: string;
    assistantMessage?: string | null;
    errorMessage?: string | null;
    startedAt: Date;
    completedAt?: Date | null;
  } | null;
  pendingApprovals: ApprovalRequestRecord[];
  pendingChanges: PendingChangeRecord[];
  verifyResults: VerifyResultRecord[];
  updatedAt: Date;
}

export interface PendingChangeRecord {
  id: string;
  sessionId: string;
  taskRunId: string | null;
  toolName: string;
  targetPath: string;
  originalContent: string;
  nextContent: string;
  status: 'pending' | 'applied' | 'rejected';
  createdAt: Date;
}

export interface ApprovalRequestRecord {
  id: string;
  sessionId: string | null;
  taskRunId: string | null;
  toolName: string;
  targetPath: string;
  allowedPath: string;
  status: 'pending' | 'approved' | 'denied';
  decision: 'allow_once' | 'allow_session' | 'allow_always' | 'denied' | null;
  createdAt: Date;
}

export interface VerifyResultRecord {
  id: string;
  sessionId: string;
  taskRunId: string | null;
  action: 'build' | 'lint' | 'test';
  command: string;
  success: boolean;
  stdout: string;
  stderr: string;
  createdAt: Date;
}

const DEFAULT_STEPS: WorkbenchStep[] = [
  { id: 'understand', label: 'Understand request', status: 'pending' },
  { id: 'plan', label: 'Plan execution', status: 'pending' },
  { id: 'execute', label: 'Execute tools', status: 'pending' },
  { id: 'respond', label: 'Draft response', status: 'pending' },
];

function cloneDefaultSteps() {
  return DEFAULT_STEPS.map((step) => ({ ...step }));
}

function normalizeRow(sessionId: string, row?: typeof sessionWorkbenchStates.$inferSelect): WorkbenchSnapshot {
  if (!row) {
    return {
      sessionId,
      runStatus: 'idle',
      currentStep: null,
      steps: cloneDefaultSteps(),
      lastUserMessage: null,
      latestTaskRun: null,
      pendingApprovals: [],
      pendingChanges: [],
      verifyResults: [],
      updatedAt: new Date(),
    };
  }

  const db = getDb();
  const latestTaskRun = db
    .select()
    .from(taskRuns)
    .where(eq(taskRuns.sessionId, sessionId))
    .orderBy(desc(taskRuns.startedAt))
    .get();
  const approvalRows = db
    .select()
    .from(approvalRequests)
    .where(
      eq(
        latestTaskRun?.id ? approvalRequests.taskRunId : approvalRequests.sessionId,
        latestTaskRun?.id || sessionId
      )
    )
    .orderBy(desc(approvalRequests.createdAt))
    .all() as ApprovalRequestRecord[];
  const pendingChangeRows = db
    .select()
    .from(pendingChanges)
    .where(
      eq(
        latestTaskRun?.id ? pendingChanges.taskRunId : pendingChanges.sessionId,
        latestTaskRun?.id || sessionId
      )
    )
    .orderBy(desc(pendingChanges.createdAt))
    .all() as PendingChangeRecord[];
  const verifyResultRows = db
    .select()
    .from(verifyResults)
    .where(
      eq(
        latestTaskRun?.id ? verifyResults.taskRunId : verifyResults.sessionId,
        latestTaskRun?.id || sessionId
      )
    )
    .orderBy(desc(verifyResults.createdAt))
    .limit(10)
    .all() as VerifyResultRecord[];

  return {
    sessionId,
    runStatus: row.runStatus as WorkbenchSnapshot['runStatus'],
    currentStep: row.currentStep,
    steps: Array.isArray(row.steps) ? row.steps as WorkbenchStep[] : cloneDefaultSteps(),
    lastUserMessage: row.lastUserMessage,
    latestTaskRun: latestTaskRun || null,
    pendingApprovals: approvalRows,
    pendingChanges: pendingChangeRows,
    verifyResults: verifyResultRows,
    updatedAt: row.updatedAt,
  };
}

function upsertSnapshot(snapshot: WorkbenchSnapshot) {
  const db = getDb();
  db.insert(sessionWorkbenchStates).values({
    sessionId: snapshot.sessionId,
    runStatus: snapshot.runStatus,
    currentStep: snapshot.currentStep,
    steps: snapshot.steps,
    lastUserMessage: snapshot.lastUserMessage,
    updatedAt: snapshot.updatedAt,
  }).onConflictDoUpdate({
    target: sessionWorkbenchStates.sessionId,
    set: {
      runStatus: snapshot.runStatus,
      currentStep: snapshot.currentStep,
      steps: snapshot.steps,
      lastUserMessage: snapshot.lastUserMessage,
      updatedAt: snapshot.updatedAt,
    },
  }).run();
}

export function getWorkbenchSnapshot(sessionId: string) {
  const db = getDb();
  const row = db.select().from(sessionWorkbenchStates).where(eq(sessionWorkbenchStates.sessionId, sessionId)).get();
  return normalizeRow(sessionId, row);
}

export function startWorkbenchRun(sessionId: string, lastUserMessage: string) {
  const steps = cloneDefaultSteps();
  steps[0].status = 'completed';
  steps[1].status = 'in_progress';

  const snapshot: WorkbenchSnapshot = {
    sessionId,
    runStatus: 'running',
    currentStep: steps[1].id,
    steps,
    lastUserMessage,
    pendingApprovals: getWorkbenchSnapshot(sessionId).pendingApprovals,
    pendingChanges: getWorkbenchSnapshot(sessionId).pendingChanges,
    verifyResults: getWorkbenchSnapshot(sessionId).verifyResults,
    updatedAt: new Date(),
  };

  upsertSnapshot(snapshot);
  return snapshot;
}

export function markWorkbenchStep(sessionId: string, stepId: string, status: WorkbenchStep['status']) {
  const snapshot = getWorkbenchSnapshot(sessionId);
  const nextSteps = snapshot.steps.map((step) => {
    if (step.id === stepId) {
      return { ...step, status };
    }

    if (status === 'in_progress' && step.status === 'in_progress') {
      return { ...step, status: 'completed' as const };
    }

    return step;
  });

  const currentStep = status === 'in_progress' ? stepId : snapshot.currentStep;
  const nextSnapshot: WorkbenchSnapshot = {
    ...snapshot,
    currentStep,
    steps: nextSteps,
    pendingApprovals: snapshot.pendingApprovals,
    pendingChanges: snapshot.pendingChanges,
    verifyResults: snapshot.verifyResults,
    updatedAt: new Date(),
  };

  upsertSnapshot(nextSnapshot);
  return nextSnapshot;
}

export function completeWorkbenchRun(sessionId: string) {
  const snapshot = getWorkbenchSnapshot(sessionId);
  const steps = snapshot.steps.map((step) => ({ ...step, status: 'completed' as const }));
  const nextSnapshot: WorkbenchSnapshot = {
    ...snapshot,
    runStatus: 'completed',
    currentStep: 'respond',
    steps,
    pendingApprovals: snapshot.pendingApprovals,
    pendingChanges: snapshot.pendingChanges,
    verifyResults: snapshot.verifyResults,
    updatedAt: new Date(),
  };

  upsertSnapshot(nextSnapshot);
  return nextSnapshot;
}

export function failWorkbenchRun(sessionId: string, stepId?: string | null) {
  const snapshot = getWorkbenchSnapshot(sessionId);
  const currentStep = stepId || snapshot.currentStep;
  const steps = snapshot.steps.map((step) =>
    step.id === currentStep ? { ...step, status: 'error' as const } : step
  );

  const nextSnapshot: WorkbenchSnapshot = {
    ...snapshot,
    runStatus: 'error',
    currentStep: currentStep || null,
    steps,
    pendingApprovals: snapshot.pendingApprovals,
    pendingChanges: snapshot.pendingChanges,
    verifyResults: snapshot.verifyResults,
    updatedAt: new Date(),
  };

  upsertSnapshot(nextSnapshot);
  return nextSnapshot;
}

export function queuePendingChange(input: {
  sessionId: string;
  taskRunId?: string | null;
  toolName: string;
  targetPath: string;
  originalContent: string;
  nextContent: string;
}) {
  const db = getDb();
  const record: PendingChangeRecord = {
    id: crypto.randomUUID(),
    sessionId: input.sessionId,
    taskRunId: input.taskRunId || null,
    toolName: input.toolName,
    targetPath: input.targetPath,
    originalContent: input.originalContent,
    nextContent: input.nextContent,
    status: 'pending',
    createdAt: new Date(),
  };

  db.insert(pendingChanges).values(record).run();
  return record;
}

export function applyPendingChange(changeId: string) {
  const db = getDb();
  const record = db.select().from(pendingChanges).where(eq(pendingChanges.id, changeId)).get() as PendingChangeRecord | undefined;
  if (!record) {
    throw new Error('Pending change not found');
  }

  fs.mkdirSync(path.dirname(record.targetPath), { recursive: true });
  fs.writeFileSync(record.targetPath, record.nextContent, 'utf-8');

  db.update(pendingChanges)
    .set({ status: 'applied' })
    .where(eq(pendingChanges.id, changeId))
    .run();

  return db.select().from(pendingChanges).where(eq(pendingChanges.id, changeId)).get();
}

export function rejectPendingChange(changeId: string) {
  const db = getDb();
  const record = db.select().from(pendingChanges).where(eq(pendingChanges.id, changeId)).get();
  if (!record) {
    throw new Error('Pending change not found');
  }

  db.update(pendingChanges)
    .set({ status: 'rejected' })
    .where(eq(pendingChanges.id, changeId))
    .run();

  return db.select().from(pendingChanges).where(eq(pendingChanges.id, changeId)).get();
}

export function createApprovalRequest(input: {
  sessionId: string | null;
  taskRunId?: string | null;
  toolName: string;
  targetPath: string;
  allowedPath: string;
}) {
  const db = getDb();
  const record: ApprovalRequestRecord = {
    id: crypto.randomUUID(),
    sessionId: input.sessionId,
    taskRunId: input.taskRunId || null,
    toolName: input.toolName,
    targetPath: input.targetPath,
    allowedPath: input.allowedPath,
    status: 'pending',
    decision: null,
    createdAt: new Date(),
  };

  db.insert(approvalRequests).values(record).run();
  return record;
}

export function resolveApprovalRequest(changeId: string, decision: ApprovalRequestRecord['decision']) {
  const db = getDb();
  const record = db.select().from(approvalRequests).where(eq(approvalRequests.id, changeId)).get() as ApprovalRequestRecord | undefined;
  if (!record) {
    throw new Error('Approval request not found');
  }

  const status = decision === 'denied' ? 'denied' : 'approved';
  db.update(approvalRequests)
    .set({ status, decision })
    .where(eq(approvalRequests.id, changeId))
    .run();

  return db.select().from(approvalRequests).where(eq(approvalRequests.id, changeId)).get() as ApprovalRequestRecord;
}

export function recordVerifyResult(input: Omit<VerifyResultRecord, 'id' | 'createdAt'>) {
  const db = getDb();
  const record: VerifyResultRecord = {
    id: crypto.randomUUID(),
    sessionId: input.sessionId,
    taskRunId: input.taskRunId || null,
    action: input.action,
    command: input.command,
    success: input.success,
    stdout: input.stdout,
    stderr: input.stderr,
    createdAt: new Date(),
  };

  db.insert(verifyResults).values(record).run();
  return record;
}

export function recordRequirement(input: Omit<RequirementRecord, 'id' | 'createdAt' | 'status'>) {
  const db = getDb();
  const record: RequirementRecord = {
    id: crypto.randomUUID(),
    sessionId: input.sessionId,
    title: input.title,
    content: input.content,
    acceptanceCriteria: input.acceptanceCriteria,
    status: 'pending',
    createdAt: new Date(),
  };

  db.insert(requirements).values(record).run();
  return record;
}

export function recordQualityLog(input: Omit<QualityLogRecord, 'id' | 'createdAt' | 'isFixed'>) {
  const db = getDb();
  const record: QualityLogRecord = {
    id: crypto.randomUUID(),
    sessionId: input.sessionId,
    taskRunId: input.taskRunId || null,
    fileCtx: input.fileCtx,
    issueType: input.issueType,
    description: input.description,
    suggestion: input.suggestion,
    isFixed: false,
    createdAt: new Date(),
  };

  db.insert(qualityLogs).values(record).run();
  return record;
}

export function recordBugPattern(input: Omit<BugPatternRecord, 'id' | 'createdAt'>) {
  const db = getDb();
  const record: BugPatternRecord = {
    id: crypto.randomUUID(),
    pattern: input.pattern,
    solution: input.solution,
    category: input.category,
    createdAt: new Date(),
  };

  db.insert(bugPatterns).values(record).run();
  return record;
}

export function createKnowledgeBase(input: {
  name: string;
  description?: string | null;
  providerId?: string | null;
  config?: any;
}) {
  const db = getDb();
  const record: KnowledgeBaseRecord = {
    id: crypto.randomUUID(),
    name: input.name,
    description: input.description || null,
    providerId: input.providerId || null,
    config: input.config || {},
    createdAt: new Date(),
  };

  db.insert(knowledgeBases).values(record).run();
  return record;
}

export function addDocumentToKB(kbId: string, fileName: string, filePath: string, content: string) {
  const db = getDb();
  const docId = crypto.randomUUID();

  db.insert(documents).values({
    id: docId,
    kbId,
    fileName,
    filePath,
    status: 'completed',
    createdAt: new Date(),
  }).run();

  // Simple chunking for now: split by paragraphs
  const chunks = content.split('\n\n').filter((c) => c.trim().length > 0);

  for (const chunkContent of chunks) {
    db.insert(documentChunks).values({
      id: crypto.randomUUID(),
      docId,
      content: chunkContent.trim(),
    }).run();
  }

  return docId;
}
