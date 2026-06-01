import { sqliteTable, text, integer } from "drizzle-orm/sqlite-core";

export const sessions = sqliteTable("sessions", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  archivedAt: integer("archived_at", { mode: "timestamp" }),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
});

export const messages = sqliteTable("messages", {
  id: text("id").primaryKey(),
  sessionId: text("session_id").references(() => sessions.id),
  taskRunId: text("task_run_id"),
  role: text("role").notNull(),
  content: text("content").notNull(),
  toolCalls: text("tool_calls", { mode: "json" }),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
});

export const themes = sqliteTable("themes", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  tokens: text("tokens", { mode: "json" }).notNull(),
  isDark: integer("is_dark", { mode: "boolean" }).default(false),
});

export const traceLogs = sqliteTable("trace_logs", {
  id: text("id").primaryKey(),
  sessionId: text("session_id").references(() => sessions.id),
  taskRunId: text("task_run_id"),
  step: integer("step").notNull(),
  toolName: text("tool_name"),
  content: text("content").notNull(),
  status: text("status").notNull().default("success"),
  errorMessage: text("error_message"),
  tokenUsage: text("token_usage", { mode: "json" }),
  latency: integer("latency"),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
});

export const providers = sqliteTable("providers", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  providerType: text("provider_type").notNull(),
  baseUrl: text("base_url"),
  model: text("model").notNull(),
  isActive: integer("is_active", { mode: "boolean" }).default(false),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
});

export const toolPermissions = sqliteTable("tool_permissions", {
  id: text("id").primaryKey(),
  toolName: text("tool_name").notNull(),
  allowedPath: text("allowed_path"),
  requiresApproval: integer("requires_approval", { mode: "boolean" }).default(true),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
});

export const approvalLogs = sqliteTable("approval_logs", {
  id: text("id").primaryKey(),
  toolName: text("tool_name").notNull(),
  targetPath: text("target_path").notNull(),
  decision: text("decision").notNull(),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
});

export const taskRuns = sqliteTable("task_runs", {
  id: text("id").primaryKey(),
  sessionId: text("session_id").notNull().references(() => sessions.id),
  status: text("status").notNull().default("running"),
  userMessage: text("user_message").notNull(),
  assistantMessage: text("assistant_message"),
  errorMessage: text("error_message"),
  startedAt: integer("started_at", { mode: "timestamp" }).notNull(),
  completedAt: integer("completed_at", { mode: "timestamp" }),
});

export const sessionWorkbenchStates = sqliteTable("session_workbench_states", {
  sessionId: text("session_id").primaryKey().references(() => sessions.id),
  runStatus: text("run_status").notNull().default("idle"),
  currentStep: text("current_step"),
  steps: text("steps", { mode: "json" }).notNull(),
  lastUserMessage: text("last_user_message"),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
});

export const pendingChanges = sqliteTable("pending_changes", {
  id: text("id").primaryKey(),
  sessionId: text("session_id").notNull().references(() => sessions.id),
  taskRunId: text("task_run_id"),
  toolName: text("tool_name").notNull(),
  targetPath: text("target_path").notNull(),
  originalContent: text("original_content").notNull(),
  nextContent: text("next_content").notNull(),
  status: text("status").notNull().default("pending"),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
});

export const approvalRequests = sqliteTable("approval_requests", {
  id: text("id").primaryKey(),
  sessionId: text("session_id").references(() => sessions.id),
  taskRunId: text("task_run_id"),
  toolName: text("tool_name").notNull(),
  targetPath: text("target_path").notNull(),
  allowedPath: text("allowed_path").notNull(),
  status: text("status").notNull().default("pending"),
  decision: text("decision"),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
});

export const verifyResults = sqliteTable("verify_results", {
  id: text("id").primaryKey(),
  sessionId: text("session_id").notNull().references(() => sessions.id),
  taskRunId: text("task_run_id"),
  action: text("action").notNull(),
  command: text("command").notNull(),
  success: integer("success", { mode: "boolean" }).notNull(),
  stdout: text("stdout").notNull(),
  stderr: text("stderr").notNull(),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
});

// --- Knowledge Base Tables ---

export const knowledgeBases = sqliteTable("knowledge_bases", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description"),
  providerId: text("provider_id").references(() => providers.id),
  config: text("config", { mode: "json" }), // Embedding config, chunking strategy
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
});

export const documents = sqliteTable("documents", {
  id: text("id").primaryKey(),
  kbId: text("kb_id").notNull().references(() => knowledgeBases.id),
  fileName: text("file_name").notNull(),
  filePath: text("file_path"),
  fileType: text("file_type"),
  status: text("status").notNull().default("pending"), // pending, processing, completed, error
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
});

export const documentChunks = sqliteTable("document_chunks", {
  id: text("id").primaryKey(),
  docId: text("doc_id").notNull().references(() => documents.id),
  content: text("content").notNull(),
  metadata: text("metadata", { mode: "json" }), // page number, etc.
  embedding: text("embedding"), // Store as stringified JSON if sqlite-vec is not used directly
});

// --- Quality & Requirements Tables ---

export const requirements = sqliteTable("requirements", {
  id: text("id").primaryKey(),
  sessionId: text("session_id").references(() => sessions.id),
  title: text("title").notNull(),
  content: text("content").notNull(), // Original User Story
  acceptanceCriteria: text("acceptance_criteria", { mode: "json" }), // Extracted ACs
  status: text("status").notNull().default("pending"), // pending, implemented, verified
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
});

export const qualityLogs = sqliteTable("quality_logs", {
  id: text("id").primaryKey(),
  sessionId: text("session_id").references(() => sessions.id),
  taskRunId: text("task_run_id"),
  fileCtx: text("file_ctx"), // File path or context
  issueType: text("issue_type").notNull(), // logic_gap, security, edge_case, convention
  description: text("description").notNull(),
  suggestion: text("suggestion"),
  isFixed: integer("is_fixed", { mode: "boolean" }).default(false),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
});

export const bugPatterns = sqliteTable("bug_patterns", {
  id: text("id").primaryKey(),
  pattern: text("pattern").notNull(), // Description of the bug pattern
  solution: text("solution").notNull(), // How to fix or avoid it
  category: text("category"), // concurrency, ui, db, security
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
});
