let currentSessionId: string | null = null;
let currentTaskRunId: string | null = null;

export function setCurrentAgentSessionId(sessionId: string | null) {
  currentSessionId = sessionId;
}

export function getCurrentAgentSessionId() {
  return currentSessionId;
}

export function setCurrentTaskRunId(taskRunId: string | null) {
  currentTaskRunId = taskRunId;
}

export function getCurrentTaskRunId() {
  return currentTaskRunId;
}
