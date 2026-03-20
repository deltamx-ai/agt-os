import React from 'react';

interface ToolCall {
  step?: number;
  name: string;
  input?: unknown;
  output?: unknown;
  approval?: 'granted' | 'not_required';
  error?: string;
  status: 'running' | 'success' | 'aborted' | 'error';
}

interface ChatMessageProps {
  role: 'human' | 'ai';
  content: string;
  isStreaming?: boolean;
  toolCalls?: ToolCall[];
}

function formatPayload(payload: unknown) {
  if (payload == null) return '';
  if (typeof payload === 'string') return payload;

  try {
    return JSON.stringify(payload, null, 2);
  } catch {
    return String(payload);
  }
}

function ChatMessage({ role, content, isStreaming, toolCalls }: ChatMessageProps) {
  return (
    <div className={`chat-message chat-message--${role}`}>
      <div className="chat-message__label">
        {role === 'human' ? 'You' : 'AI'}
      </div>
      <div className="chat-message__content">
        {content}
        {isStreaming && <span className="chat-cursor" />}
      </div>
      {role === 'ai' && toolCalls && toolCalls.length > 0 ? (
        <div className="chat-message__tools">
          <div className="chat-message__tools-title">Tool History</div>
          <div className="chat-message__tools-list">
            {toolCalls.map((toolCall, index) => (
              <div className="chat-message__tool" key={`${toolCall.name}-${toolCall.step ?? index}`}>
                <div className="chat-message__tool-top">
                  <div className="chat-message__tool-name">
                    {toolCall.step ? `#${toolCall.step} ` : ''}{toolCall.name}
                  </div>
                  <div className={`chat-message__tool-status chat-message__tool-status--${toolCall.status}`}>
                    {toolCall.status}
                  </div>
                </div>
                {toolCall.approval ? (
                  <div className="chat-message__tool-approval">
                    Approval: {toolCall.approval === 'granted' ? 'granted' : 'not required'}
                  </div>
                ) : null}
                {toolCall.input !== undefined ? (
                  <pre className="chat-message__tool-block">{formatPayload(toolCall.input)}</pre>
                ) : null}
                {toolCall.output !== undefined ? (
                  <pre className="chat-message__tool-block">{formatPayload(toolCall.output)}</pre>
                ) : null}
                {toolCall.error ? (
                  <div className="chat-message__tool-error">{toolCall.error}</div>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default ChatMessage;
