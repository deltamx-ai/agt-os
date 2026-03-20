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
  pendingChanges: PendingChangeRecord[];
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

interface WorkbenchPanelProps {
  snapshot: WorkbenchSnapshot | null;
  onApplyChange: (changeId: string) => void;
  onRejectChange: (changeId: string) => void;
}

function WorkbenchPanel({ snapshot, onApplyChange, onRejectChange }: WorkbenchPanelProps) {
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
        <span className={`workbench-panel__badge workbench-panel__badge--${snapshot.runStatus}`}>
          {snapshot.runStatus}
        </span>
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
    </section>
  );
}

export default WorkbenchPanel;
