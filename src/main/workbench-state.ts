import fs from 'fs';
import path from 'path';
import { desc, eq } from 'drizzle-orm';
import { getDb } from './db';
import { pendingChanges, sessionWorkbenchStates } from '../shared/schema';

export interface WorkbenchStep {
  id: string;
  label: string;
  status: 'pending' | 'in_progress' | 'completed' | 'error';
}

export interface WorkbenchSnapshot {
  sessionId: string;
  runStatus: 'idle' | 'running' | 'completed' | 'error';
  currentStep: string | null;
  steps: WorkbenchStep[];
  lastUserMessage: string | null;
  pendingChanges: PendingChangeRecord[];
  updatedAt: Date;
}

export interface PendingChangeRecord {
  id: string;
  sessionId: string;
  toolName: string;
  targetPath: string;
  originalContent: string;
  nextContent: string;
  status: 'pending' | 'applied' | 'rejected';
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
      pendingChanges: [],
      updatedAt: new Date(),
    };
  }

  const db = getDb();
  const pendingChangeRows = db
    .select()
    .from(pendingChanges)
    .where(eq(pendingChanges.sessionId, sessionId))
    .orderBy(desc(pendingChanges.createdAt))
    .all() as PendingChangeRecord[];

  return {
    sessionId,
    runStatus: row.runStatus as WorkbenchSnapshot['runStatus'],
    currentStep: row.currentStep,
    steps: Array.isArray(row.steps) ? row.steps as WorkbenchStep[] : cloneDefaultSteps(),
    lastUserMessage: row.lastUserMessage,
    pendingChanges: pendingChangeRows,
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
    pendingChanges: getWorkbenchSnapshot(sessionId).pendingChanges,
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
    pendingChanges: snapshot.pendingChanges,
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
    pendingChanges: snapshot.pendingChanges,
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
    pendingChanges: snapshot.pendingChanges,
    updatedAt: new Date(),
  };

  upsertSnapshot(nextSnapshot);
  return nextSnapshot;
}

export function queuePendingChange(input: {
  sessionId: string;
  toolName: string;
  targetPath: string;
  originalContent: string;
  nextContent: string;
}) {
  const db = getDb();
  const record: PendingChangeRecord = {
    id: crypto.randomUUID(),
    sessionId: input.sessionId,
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
