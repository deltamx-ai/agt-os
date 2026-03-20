let currentSessionId: string | null = null;

export function setCurrentAgentSessionId(sessionId: string | null) {
  currentSessionId = sessionId;
}

export function getCurrentAgentSessionId() {
  return currentSessionId;
}
