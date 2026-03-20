import React from 'react';

interface Session {
  id: string;
  title: string;
}

interface SidebarProps {
  sessions: Session[];
  activeSessionId: string | null;
  onSelectSession: (id: string) => void;
  onNewChat: () => void;
  onOpenSettings: () => void;
}

function Sidebar({
  sessions,
  activeSessionId,
  onSelectSession,
  onNewChat,
  onOpenSettings,
}: SidebarProps) {
  return (
    <aside className="sidebar">
      <button className="sidebar__new-btn" onClick={onNewChat}>
        + New Chat
      </button>
      <div className="sidebar__list">
        {sessions.map((s) => (
          <div
            key={s.id}
            className={`sidebar__item ${s.id === activeSessionId ? 'sidebar__item--active' : ''}`}
            onClick={() => onSelectSession(s.id)}
          >
            {s.title}
          </div>
        ))}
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
