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
  updatedAt: string | number | Date;
}

interface WorkbenchPanelProps {
  snapshot: WorkbenchSnapshot | null;
}

function WorkbenchPanel({ snapshot }: WorkbenchPanelProps) {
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
    </section>
  );
}

export default WorkbenchPanel;
