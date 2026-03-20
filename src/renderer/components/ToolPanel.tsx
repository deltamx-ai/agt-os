import React from 'react';

interface ToolCall {
  id: string;
  name: string;
  input?: unknown;
  output?: unknown;
  status: 'running' | 'success' | 'aborted';
}

interface ToolPanelProps {
  toolCalls: ToolCall[];
  isStreaming: boolean;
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

function ToolPanel({ toolCalls, isStreaming }: ToolPanelProps) {
  if (toolCalls.length === 0) return null;

  return (
    <section className="tool-panel">
      <div className="tool-panel__header">
        <div>
          <h3>Tool Activity</h3>
          <p>{isStreaming ? 'Agent is using tools during this response.' : 'Last response tool trace.'}</p>
        </div>
      </div>

      <div className="tool-panel__list">
        {toolCalls.map((toolCall, index) => (
          <article className="tool-card" key={toolCall.id}>
            <div className="tool-card__top">
              <div className="tool-card__title">
                <span className="tool-card__index">#{index + 1}</span>
                <span>{toolCall.name}</span>
              </div>
              <span className={`tool-card__status tool-card__status--${toolCall.status}`}>
                {toolCall.status}
              </span>
            </div>

            {toolCall.input !== undefined && (
              <div className="tool-card__block">
                <div className="tool-card__label">Input</div>
                <pre>{formatPayload(toolCall.input)}</pre>
              </div>
            )}

            {toolCall.output !== undefined && (
              <div className="tool-card__block">
                <div className="tool-card__label">Output</div>
                <pre>{formatPayload(toolCall.output)}</pre>
              </div>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}

export default ToolPanel;
