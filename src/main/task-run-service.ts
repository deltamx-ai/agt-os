import { desc, eq } from 'drizzle-orm';
import { getDb } from './db';
import { taskRuns } from '../shared/schema';

export type TaskRunStatus = 'running' | 'completed' | 'error' | 'aborted';

export function createTaskRun(sessionId: string, userMessage: string) {
  const db = getDb();
  const taskRun = {
    id: crypto.randomUUID(),
    sessionId,
    status: 'running' as TaskRunStatus,
    userMessage,
    startedAt: new Date(),
  };

  db.insert(taskRuns).values(taskRun).run();
  return taskRun;
}

export function updateTaskRun(taskRunId: string, data: {
  status?: TaskRunStatus;
  assistantMessage?: string;
  errorMessage?: string | null;
  completedAt?: Date | null;
}) {
  const db = getDb();
  db.update(taskRuns)
    .set(data)
    .where(eq(taskRuns.id, taskRunId))
    .run();

  return db.select().from(taskRuns).where(eq(taskRuns.id, taskRunId)).get();
}

export function getLatestTaskRun(sessionId: string) {
  const db = getDb();
  return db
    .select()
    .from(taskRuns)
    .where(eq(taskRuns.sessionId, sessionId))
    .orderBy(desc(taskRuns.startedAt))
    .get();
}

export function listTaskRuns(sessionId: string) {
  const db = getDb();
  return db
    .select()
    .from(taskRuns)
    .where(eq(taskRuns.sessionId, sessionId))
    .orderBy(desc(taskRuns.startedAt))
    .all();
}
