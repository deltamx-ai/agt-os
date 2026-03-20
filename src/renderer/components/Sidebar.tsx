import React from 'react';

interface Session {
  id: string;
  title: string;
  archivedAt?: string | number | Date | null;
}

interface SidebarProps {
  sessions: Session[];
  activeSessionId: string | null;
  onSelectSession: (id: string) => void;
  onNewChat: () => void;
  onOpenSettings: () => void;
  onRenameSession: (id: string, title: string) => void;
  onToggleSessionArchived: (id: string, archived: boolean) => void;
  onDeleteSession: (id: string) => void;
  onExportSession: (id: string) => void;
}

function Sidebar({
  sessions,
  activeSessionId,
  onSelectSession,
  onNewChat,
  onOpenSettings,
  onRenameSession,
  onToggleSessionArchived,
  onDeleteSession,
  onExportSession,
}: SidebarProps) {
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [draftTitle, setDraftTitle] = React.useState('');

  const startRename = (session: Session) => {
    setEditingId(session.id);
    setDraftTitle(session.title);
  };

  const commitRename = () => {
    if (!editingId) return;
    const nextTitle = draftTitle.trim();
    if (!nextTitle) return;
    onRenameSession(editingId, nextTitle);
    setEditingId(null);
    setDraftTitle('');
  };

  const activeSessions = sessions.filter((session) => !session.archivedAt);
  const archivedSessions = sessions.filter((session) => Boolean(session.archivedAt));

  const renderSessionList = (list: Session[]) => (
    list.map((s) => (
      <div
        key={s.id}
        className={`sidebar__item ${s.id === activeSessionId ? 'sidebar__item--active' : ''}`}
      >
        {editingId === s.id ? (
          <input
            className="sidebar__rename-input"
            value={draftTitle}
            autoFocus
            onChange={(event) => setDraftTitle(event.target.value)}
            onBlur={commitRename}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                commitRename();
              }

              if (event.key === 'Escape') {
                setEditingId(null);
                setDraftTitle('');
              }
            }}
          />
        ) : (
          <>
            <button
              className="sidebar__item-title"
              type="button"
              onClick={() => onSelectSession(s.id)}
            >
              {s.title}
            </button>
            <button
              className="sidebar__item-action"
              type="button"
              onClick={() => startRename(s)}
            >
              Rename
            </button>
            <button
              className="sidebar__item-action"
              type="button"
              onClick={() => onToggleSessionArchived(s.id, !s.archivedAt)}
            >
              {s.archivedAt ? 'Restore' : 'Archive'}
            </button>
            <button
              className="sidebar__item-action"
              type="button"
              onClick={() => onExportSession(s.id)}
            >
              Export
            </button>
            <button
              className="sidebar__item-action sidebar__item-action--danger"
              type="button"
              onClick={() => onDeleteSession(s.id)}
            >
              Delete
            </button>
          </>
        )}
      </div>
    ))
  );

  return (
    <aside className="sidebar">
      <button className="sidebar__new-btn" onClick={onNewChat}>
        + New Chat
      </button>
      <div className="sidebar__list">
        <div className="sidebar__section">
          <div className="sidebar__section-title">Active</div>
          {activeSessions.length > 0 ? renderSessionList(activeSessions) : (
            <div className="sidebar__empty">No active sessions</div>
          )}
        </div>
        <div className="sidebar__section">
          <div className="sidebar__section-title">Archived</div>
          {archivedSessions.length > 0 ? renderSessionList(archivedSessions) : (
            <div className="sidebar__empty">No archived sessions</div>
          )}
        </div>
      </div>
      <div className="sidebar__footer">
        <button
          className="sidebar__settings-btn"
          type="button"
          onClick={onOpenSettings}
          aria-label="Open settings"
        >
          ...
        </button>
      </div>
    </aside>
  );
}

export default Sidebar;
