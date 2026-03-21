import React from 'react';
import type { ApprovalRequestRecord, ToolCall, WorkbenchSnapshot } from '../types';

interface WorkbenchPanelProps {
  snapshot: WorkbenchSnapshot | null;
  toolCalls: ToolCall[];
  onApplyChange: (changeId: string) => void;
  onRejectChange: (changeId: string) => void;
  onResolveApproval: (requestId: string, decision: ApprovalRequestRecord['decision']) => void;
  onResumeTask: () => void;
  canResume: boolean;
  onClose: () => void;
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

function WorkbenchPanel({
  snapshot,
  toolCalls,
  onApplyChange,
  onRejectChange,
  onResolveApproval,
  onResumeTask,
  canResume,
  onClose,
}: WorkbenchPanelProps) {
  if (!snapshot && toolCalls.length === 0) {
    return null;
  }

  return (
    <div className="action-center-backdrop" onClick={onClose}>
      <section className="workbench-panel" onClick={(event) => event.stopPropagation()}>
        <div className="workbench-panel__header">
          <div>
            <h3>Task Actions</h3>
            <p>{snapshot?.latestTaskRun?.userMessage || snapshot?.lastUserMessage || 'Runtime details for the current task.'}</p>
          </div>
          <div className="workbench-panel__header-actions">
            {snapshot?.lastUserMessage && canResume ? (
              <button className="workbench-panel__resume" type="button" onClick={onResumeTask}>
                Resume Last Task
              </button>
            ) : null}
            {snapshot?.latestTaskRun ? (
              <span className={`workbench-panel__badge workbench-panel__badge--${snapshot.latestTaskRun.status === 'aborted' ? 'error' : snapshot.latestTaskRun.status}`}>
                {snapshot.latestTaskRun.status}
              </span>
            ) : snapshot ? (
              <span className={`workbench-panel__badge workbench-panel__badge--${snapshot.runStatus}`}>
                {snapshot.runStatus}
              </span>
            ) : null}
            <button className="workbench-panel__close" type="button" onClick={onClose}>
              Close
            </button>
          </div>
        </div>

        {snapshot ? (
          <>
            <div className="workbench-section">
              <div className="workbench-section__title">Approval Inbox</div>
              {snapshot.pendingApprovals.length === 0 ? (
                <div className="workbench-empty">No approval requests waiting.</div>
              ) : (
                <div className="workbench-approval-list">
                  {snapshot.pendingApprovals.map((request) => (
                    <article className="workbench-approval-card" key={request.id}>
                      <div className="workbench-approval-card__body">
                        <div className="workbench-approval-card__title">{request.toolName}</div>
                        <div className="workbench-approval-card__path">{request.targetPath}</div>
                        <div className={`workbench-change-card__status workbench-change-card__status--${request.status}`}>
                          {request.status}
                        </div>
                      </div>
                      {request.status === 'pending' ? (
                        <div className="workbench-approval-card__actions">
                          <button type="button" onClick={() => onResolveApproval(request.id, 'denied')}>Deny</button>
                          <button type="button" onClick={() => onResolveApproval(request.id, 'allow_once')}>Allow Once</button>
                          <button type="button" onClick={() => onResolveApproval(request.id, 'allow_session')}>Allow Session</button>
                          <button type="button" onClick={() => onResolveApproval(request.id, 'allow_always')}>Always Allow</button>
                        </div>
                      ) : (
                        <div className="workbench-empty">Decision: {request.decision}</div>
                      )}
                    </article>
                  ))}
                </div>
              )}
            </div>

            <div className="workbench-section">
              <div className="workbench-section__title">Pending Changes</div>
              {snapshot.pendingChanges.length === 0 ? (
                <div className="workbench-empty">No file changes waiting for review.</div>
              ) : (
                <div className="workbench-change-list">
                  {snapshot.pendingChanges.map((change) => (
                    <article className="workbench-change-card" key={change.id}>
                      <div className="workbench-change-card__top">
                        <div>
                          <div className="workbench-change-card__path">{change.targetPath}</div>
                          <div className={`workbench-change-card__status workbench-change-card__status--${change.status}`}>
                            {change.status}
                          </div>
                        </div>
                        {change.status === 'pending' ? (
                          <div className="workbench-change-card__actions">
                            <button type="button" onClick={() => onApplyChange(change.id)}>Apply</button>
                            <button type="button" onClick={() => onRejectChange(change.id)}>Reject</button>
                          </div>
                        ) : null}
                      </div>
                      <div className="workbench-change-card__content">
                        <div>
                          <div className="workbench-change-card__label">Before</div>
                          <pre>{change.originalContent}</pre>
                        </div>
                        <div>
                          <div className="workbench-change-card__label">After</div>
                          <pre>{change.nextContent}</pre>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </div>

            <div className="workbench-section">
              <div className="workbench-section__title">Verify Results</div>
              {snapshot.verifyResults.length === 0 ? (
                <div className="workbench-empty">No verification runs yet.</div>
              ) : (
                <div className="workbench-verify-list">
                  {snapshot.verifyResults.map((result) => (
                    <article className="workbench-verify-card" key={result.id}>
                      <div className="workbench-verify-card__top">
                        <div>
                          <div className="workbench-verify-card__title">{result.action}</div>
                          <div className="workbench-approval-card__path">{result.command}</div>
                        </div>
                        <div className={`workbench-change-card__status workbench-change-card__status--${result.success ? 'approved' : 'denied'}`}>
                          {result.success ? 'success' : 'failed'}
                        </div>
                      </div>
                      {result.stdout ? (
                        <div className="workbench-verify-card__block">
                          <div className="workbench-change-card__label">Stdout</div>
                          <pre>{result.stdout}</pre>
                        </div>
                      ) : null}
                      {result.stderr ? (
                        <div className="workbench-verify-card__block">
                          <div className="workbench-change-card__label">Stderr</div>
                          <pre>{result.stderr}</pre>
                        </div>
                      ) : null}
                    </article>
                  ))}
                </div>
              )}
            </div>
          </>
        ) : null}

        <div className="workbench-section">
          <div className="workbench-section__title">Tool Trace</div>
          {toolCalls.length === 0 ? (
            <div className="workbench-empty">No tool trace in the current response.</div>
          ) : (
            <div className="tool-panel__list">
              {toolCalls.map((toolCall, index) => (
                <article className="tool-card" key={toolCall.id || `${toolCall.name}-${index}`}>
                  <div className="tool-card__top">
                    <div className="tool-card__title">
                      <span className="tool-card__index">#{index + 1}</span>
                      <span>{toolCall.name}</span>
                    </div>
                    <span className={`tool-card__status tool-card__status--${toolCall.status}`}>
                      {toolCall.status}
                    </span>
                  </div>

                  {toolCall.input !== undefined ? (
                    <div className="tool-card__block">
                      <div className="tool-card__label">Input</div>
                      <pre>{formatPayload(toolCall.input)}</pre>
                    </div>
                  ) : null}

                  {toolCall.output !== undefined ? (
                    <div className="tool-card__block">
                      <div className="tool-card__label">Output</div>
                      <pre>{formatPayload(toolCall.output)}</pre>
                    </div>
                  ) : null}
                </article>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

export default WorkbenchPanel;
