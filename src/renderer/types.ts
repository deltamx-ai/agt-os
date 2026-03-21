export interface ToolCall {
  id?: string;
  step?: number;
  name: string;
  input?: unknown;
  output?: unknown;
  approval?: 'granted' | 'not_required';
  error?: string;
  status: 'running' | 'success' | 'aborted' | 'error';
}

export interface Message {
  id: string;
  role: 'human' | 'ai';
  content: string;
  toolCalls?: ToolCall[];
}

export interface Session {
  id: string;
  title: string;
  archivedAt?: string | number | Date | null;
}

export interface Provider {
  id: string;
  name: string;
  providerType: string;
  model: string;
  baseUrl?: string | null;
  isActive?: boolean | null;
}

export interface WorkbenchStep {
  id: string;
  label: string;
  status: 'pending' | 'in_progress' | 'completed' | 'error';
}

export interface PendingChangeRecord {
  id: string;
  sessionId: string;
  toolName: string;
  targetPath: string;
  originalContent: string;
  nextContent: string;
  status: 'pending' | 'applied' | 'rejected';
  createdAt: string | number | Date;
}

export interface ApprovalRequestRecord {
  id: string;
  sessionId: string | null;
  toolName: string;
  targetPath: string;
  allowedPath: string;
  status: 'pending' | 'approved' | 'denied';
  decision: 'allow_once' | 'allow_session' | 'allow_always' | 'denied' | null;
  createdAt: string | number | Date;
}

export interface VerifyResultRecord {
  id: string;
  sessionId: string;
  action: 'build' | 'lint' | 'test';
  command: string;
  success: boolean;
  stdout: string;
  stderr: string;
  createdAt: string | number | Date;
}

export interface TaskRun {
  id: string;
  sessionId: string;
  status: 'running' | 'completed' | 'error' | 'aborted';
  userMessage: string;
  assistantMessage?: string | null;
  errorMessage?: string | null;
  startedAt: string | number | Date;
  completedAt?: string | number | Date | null;
}

export interface WorkbenchSnapshot {
  sessionId: string;
  runStatus: 'idle' | 'running' | 'completed' | 'error';
  currentStep: string | null;
  steps: WorkbenchStep[];
  lastUserMessage: string | null;
  latestTaskRun: TaskRun | null;
  pendingChanges: PendingChangeRecord[];
  pendingApprovals: ApprovalRequestRecord[];
  verifyResults: VerifyResultRecord[];
  updatedAt: string | number | Date;
}
