import { eq, asc, desc } from 'drizzle-orm';
import { getDb } from './db';
import {
  approvalRequests,
  messages,
  pendingChanges,
  sessions,
  sessionWorkbenchStates,
  taskRuns,
  traceLogs,
  verifyResults,
} from '../shared/schema';
import { getWorkbenchSnapshot } from './workbench-state';

export function createSession(title: string) {
  const db = getDb();
  const session = {
    id: crypto.randomUUID(),
    title,
    createdAt: new Date(),
  };
  db.insert(sessions).values(session).run();
  return session;
}

export function listSessions() {
  const db = getDb();
  return db
    .select()
    .from(sessions)
    .orderBy(asc(sessions.archivedAt), desc(sessions.createdAt))
    .all();
}

export function updateSessionTitle(sessionId: string, title: string) {
  const db = getDb();
  const nextTitle = title.trim();
  if (!nextTitle) {
    throw new Error('Session title cannot be empty');
  }

  db.update(sessions)
    .set({ title: nextTitle })
    .where(eq(sessions.id, sessionId))
    .run();

  return db.select().from(sessions).where(eq(sessions.id, sessionId)).get();
}

export function setSessionArchived(sessionId: string, archived: boolean) {
  const db = getDb();
  db.update(sessions)
    .set({ archivedAt: archived ? new Date() : null })
    .where(eq(sessions.id, sessionId))
    .run();

  return db.select().from(sessions).where(eq(sessions.id, sessionId)).get();
}

export function deleteSession(sessionId: string) {
  const db = getDb();
  db.delete(messages).where(eq(messages.sessionId, sessionId)).run();
  db.delete(traceLogs).where(eq(traceLogs.sessionId, sessionId)).run();
  db.delete(sessionWorkbenchStates).where(eq(sessionWorkbenchStates.sessionId, sessionId)).run();
  db.delete(pendingChanges).where(eq(pendingChanges.sessionId, sessionId)).run();
  db.delete(approvalRequests).where(eq(approvalRequests.sessionId, sessionId)).run();
  db.delete(verifyResults).where(eq(verifyResults.sessionId, sessionId)).run();
  db.delete(sessions).where(eq(sessions.id, sessionId)).run();
  return true;
}

export function listSessionMessages(sessionId: string) {
  const db = getDb();
  return db
    .select()
    .from(messages)
    .where(eq(messages.sessionId, sessionId))
    .orderBy(messages.createdAt)
    .all();
}

export function buildSessionExport(sessionId: string) {
  const db = getDb();
  const session = db.select().from(sessions).where(eq(sessions.id, sessionId)).get();
  if (!session) {
    throw new Error('Session not found');
  }

  const runs = db
    .select()
    .from(taskRuns)
    .where(eq(taskRuns.sessionId, sessionId))
    .orderBy(desc(taskRuns.startedAt))
    .all();

  return {
    session,
    taskRuns: runs.map((taskRun) => ({
      run: taskRun,
      messages: db.select().from(messages).where(eq(messages.taskRunId, taskRun.id)).orderBy(messages.createdAt).all(),
      traceLogs: db.select().from(traceLogs).where(eq(traceLogs.taskRunId, taskRun.id)).orderBy(traceLogs.createdAt).all(),
      pendingChanges: db.select().from(pendingChanges).where(eq(pendingChanges.taskRunId, taskRun.id)).orderBy(pendingChanges.createdAt).all(),
      approvalRequests: db.select().from(approvalRequests).where(eq(approvalRequests.taskRunId, taskRun.id)).orderBy(approvalRequests.createdAt).all(),
      verifyResults: db.select().from(verifyResults).where(eq(verifyResults.taskRunId, taskRun.id)).orderBy(verifyResults.createdAt).all(),
    })),
    messages: listSessionMessages(sessionId),
    traceLogs: db
      .select()
      .from(traceLogs)
      .where(eq(traceLogs.sessionId, sessionId))
      .orderBy(traceLogs.createdAt)
      .all(),
    workbench: getWorkbenchSnapshot(sessionId),
  };
}
