import React from 'react';

interface WorkbenchStep {
  id: string;
  label: string;
  status: 'pending' | 'in_progress' | 'completed' | 'error';
}

interface WorkbenchSnapshot {
  sessionId: string;
  runStatus: 'idle' | 'running' | 'completed' | 'error';
  currentStep: string | null;
  steps: WorkbenchStep[];
  lastUserMessage: string | null;
  pendingApprovals: ApprovalRequestRecord[];
  pendingChanges: PendingChangeRecord[];
  verifyResults: VerifyResultRecord[];
  updatedAt: string | number | Date;
}

interface PendingChangeRecord {
  id: string;
  sessionId: string;
  toolName: string;
  targetPath: string;
  originalContent: string;
  nextContent: string;
  status: 'pending' | 'applied' | 'rejected';
  createdAt: string | number | Date;
}

interface ApprovalRequestRecord {
  id: string;
  sessionId: string | null;
  toolName: string;
  targetPath: string;
  allowedPath: string;
  status: 'pending' | 'approved' | 'denied';
  decision: 'allow_once' | 'allow_session' | 'allow_always' | 'denied' | null;
  createdAt: string | number | Date;
}

interface VerifyResultRecord {
  id: string;
  sessionId: string;
  action: 'build' | 'lint' | 'test';
  command: string;
  success: boolean;
  stdout: string;
  stderr: string;
  createdAt: string | number | Date;
}

interface WorkbenchPanelProps {
  snapshot: WorkbenchSnapshot | null;
  onApplyChange: (changeId: string) => void;
  onRejectChange: (changeId: string) => void;
  onResolveApproval: (requestId: string, decision: ApprovalRequestRecord['decision']) => void;
  onResumeTask: () => void;
  canResume: boolean;
}

function WorkbenchPanel({
  snapshot,
  onApplyChange,
  onRejectChange,
  onResolveApproval,
  onResumeTask,
  canResume,
}: WorkbenchPanelProps) {
  if (!snapshot) {
    return null;
  }

  return (
    <section className="workbench-panel">
      <div className="workbench-panel__header">
        <div>
          <h3>Task Plan</h3>
          <p>{snapshot.lastUserMessage || 'No active task yet.'}</p>
        </div>
        <div className="workbench-panel__header-actions">
          {snapshot.lastUserMessage && canResume ? (
            <button className="workbench-panel__resume" type="button" onClick={onResumeTask}>
              Resume Last Task
            </button>
          ) : null}
          <span className={`workbench-panel__badge workbench-panel__badge--${snapshot.runStatus}`}>
            {snapshot.runStatus}
          </span>
        </div>
      </div>

      <div className="workbench-plan">
        {snapshot.steps.map((step, index) => (
          <div className="workbench-step" key={step.id}>
            <div className={`workbench-step__index workbench-step__index--${step.status}`}>
              {index + 1}
            </div>
            <div className="workbench-step__body">
              <div className="workbench-step__label">{step.label}</div>
              <div className={`workbench-step__status workbench-step__status--${step.status}`}>
                {step.status.replace('_', ' ')}
              </div>
            </div>
          </div>
        ))}
      </div>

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
    </section>
  );
}

export default WorkbenchPanel;
