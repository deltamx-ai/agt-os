import { app } from 'electron';
import { join } from 'path';
import Database from 'better-sqlite3';
import { drizzle, BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import * as schema from '../shared/schema';

let _db: BetterSQLite3Database<typeof schema> | null = null;

export function getDb() {
  if (!_db) {
    const dbPath = join(app.getPath('userData'), 'agt-os.db');
    const sqlite = new Database(dbPath);
    sqlite.pragma('journal_mode = WAL');
    _db = drizzle(sqlite, { schema });
  }
  return _db;
}

export function initDatabase() {
  const db = getDb();
  const sqlite = (db as unknown as { session: { client: Database.Database } }).session.client;

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      archived_at INTEGER,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      session_id TEXT REFERENCES sessions(id),
      task_run_id TEXT,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      tool_calls TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS themes (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      tokens TEXT NOT NULL,
      is_dark INTEGER DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS trace_logs (
      id TEXT PRIMARY KEY,
      session_id TEXT REFERENCES sessions(id),
      task_run_id TEXT,
      step INTEGER NOT NULL,
      tool_name TEXT,
      content TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'success',
      error_message TEXT,
      token_usage TEXT,
      latency INTEGER,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS providers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      provider_type TEXT NOT NULL,
      base_url TEXT,
      model TEXT NOT NULL,
      is_active INTEGER DEFAULT 0,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tool_permissions (
      id TEXT PRIMARY KEY,
      tool_name TEXT NOT NULL,
      allowed_path TEXT,
      requires_approval INTEGER DEFAULT 1,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS approval_logs (
      id TEXT PRIMARY KEY,
      tool_name TEXT NOT NULL,
      target_path TEXT NOT NULL,
      decision TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS task_runs (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES sessions(id),
      status TEXT NOT NULL DEFAULT 'running',
      user_message TEXT NOT NULL,
      assistant_message TEXT,
      error_message TEXT,
      started_at INTEGER NOT NULL,
      completed_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS session_workbench_states (
      session_id TEXT PRIMARY KEY REFERENCES sessions(id),
      run_status TEXT NOT NULL DEFAULT 'idle',
      current_step TEXT,
      steps TEXT NOT NULL,
      last_user_message TEXT,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS pending_changes (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES sessions(id),
      task_run_id TEXT,
      tool_name TEXT NOT NULL,
      target_path TEXT NOT NULL,
      original_content TEXT NOT NULL,
      next_content TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS approval_requests (
      id TEXT PRIMARY KEY,
      session_id TEXT REFERENCES sessions(id),
      task_run_id TEXT,
      tool_name TEXT NOT NULL,
      target_path TEXT NOT NULL,
      allowed_path TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      decision TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS verify_results (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES sessions(id),
      task_run_id TEXT,
      action TEXT NOT NULL,
      command TEXT NOT NULL,
      success INTEGER NOT NULL,
      stdout TEXT NOT NULL,
      stderr TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
  `);

  const sessionColumns = sqlite.prepare(`PRAGMA table_info(sessions)`).all() as Array<{ name: string }>;
  if (!sessionColumns.some((column) => column.name === 'archived_at')) {
    sqlite.exec(`ALTER TABLE sessions ADD COLUMN archived_at INTEGER`);
  }

  const ensureColumn = (table: string, column: string, definition: string) => {
    const columns = sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!columns.some((item) => item.name === column)) {
      sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${definition}`);
    }
  };

  ensureColumn('messages', 'task_run_id', 'task_run_id TEXT');
  ensureColumn('trace_logs', 'task_run_id', 'task_run_id TEXT');
  ensureColumn('pending_changes', 'task_run_id', 'task_run_id TEXT');
  ensureColumn('approval_requests', 'task_run_id', 'task_run_id TEXT');
  ensureColumn('verify_results', 'task_run_id', 'task_run_id TEXT');

  return db;
}
