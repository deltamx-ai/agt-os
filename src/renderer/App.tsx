import React, { useState, useEffect, useRef, useCallback } from 'react';
import ChatMessage from './components/ChatMessage';
import ChatInput from './components/ChatInput';
import Sidebar from './components/Sidebar';
import WorkbenchPanel from './components/WorkbenchPanel';
import type { Message, Session, ToolCall, WorkbenchSnapshot } from './types';
import './chat.css';

// @ts-expect-error electron exposed via preload
const ipc = window.electron.ipcRenderer;

function App() {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamingContent, setStreamingContent] = useState('');
  const [toolCalls, setToolCalls] = useState<ToolCall[]>([]);
  const [workbench, setWorkbench] = useState<WorkbenchSnapshot | null>(null);
  const [hasProvider, setHasProvider] = useState<boolean | null>(null);
  const [isActionCenterOpen, setIsActionCenterOpen] = useState(false);
  const messageListRef = useRef<HTMLDivElement>(null);

  const activeSession = sessions.find((session) => session.id === activeSessionId) || null;
  const activeSessionsCount = sessions.filter((session) => !session.archivedAt).length;
  const actionItemsCount =
    (workbench?.pendingApprovals.filter((item) => item.status === 'pending').length || 0) +
    (workbench?.pendingChanges.filter((item) => item.status === 'pending').length || 0) +
    (workbench?.verifyResults.filter((item) => !item.success).length || 0);

  const scrollToBottom = useCallback(() => {
    if (messageListRef.current) {
      messageListRef.current.scrollTop = messageListRef.current.scrollHeight;
    }
  }, []);

  const loadWorkbench = useCallback((sessionId: string | null) => {
    if (!sessionId) {
      setWorkbench(null);
      return;
    }

    ipc.invoke('workbench:get', sessionId).then((snapshot: WorkbenchSnapshot) => {
      setWorkbench(snapshot);
    });
  }, []);

  const refreshSessions = useCallback(async () => {
    const list = await ipc.invoke('session:list') as Session[];
    setSessions(list);
    return list;
  }, []);

  // Check if provider is configured
  useEffect(() => {
    ipc.invoke('provider:list').then((providers: unknown[]) => {
      setHasProvider(providers.length > 0);
    });
  }, []);

  // Load sessions
  useEffect(() => {
    refreshSessions();
  }, [refreshSessions]);

  // Load messages when session changes
  useEffect(() => {
    if (!activeSessionId) return;
    ipc.invoke('session:messages', activeSessionId).then((msgs: Message[]) => {
      setMessages(msgs);
      setTimeout(scrollToBottom, 50);
    });
    loadWorkbench(activeSessionId);
  }, [activeSessionId, loadWorkbench, scrollToBottom]);

  // Streaming event listeners
  useEffect(() => {
    const onToken = (text: string) => {
      setStreamingContent((prev) => prev + text);
      loadWorkbench(activeSessionId);
      scrollToBottom();
    };

    const onDone = () => {
      setStreamingContent((prev) => {
        if (prev) {
          const completedToolCalls = toolCalls.map((toolCall) =>
            toolCall.status === 'running' ? { ...toolCall, status: 'success' as const } : toolCall
          );
          setMessages((msgs) => [
            ...msgs,
            { id: crypto.randomUUID(), role: 'ai', content: prev, toolCalls: completedToolCalls },
          ]);
        }
        return '';
      });
      setToolCalls((prev) =>
        prev.map((toolCall) =>
          toolCall.status === 'running' ? { ...toolCall, status: 'success' } : toolCall
        )
      );
      setIsStreaming(false);
      loadWorkbench(activeSessionId);
      setTimeout(scrollToBottom, 50);
    };

    const onError = (error: string) => {
      setStreamingContent('');
      setIsStreaming(false);
      const failedToolCalls = toolCalls.map((toolCall) =>
        toolCall.status === 'running'
          ? { ...toolCall, status: 'error' as const, error }
          : toolCall
      );
      setToolCalls(failedToolCalls);
      setMessages((msgs) => [
        ...msgs,
        {
          id: crypto.randomUUID(),
          role: 'ai',
          content: `Error: ${error}`,
          toolCalls: failedToolCalls,
        },
      ]);
      loadWorkbench(activeSessionId);
    };

    const onToolStart = (payload: { name?: string; input?: unknown }) => {
      setToolCalls((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          name: payload.name || 'unknown-tool',
          input: payload.input,
          status: 'running',
        },
      ]);
      loadWorkbench(activeSessionId);
    };

    const onApprovalRequested = () => {
      loadWorkbench(activeSessionId);
    };

    const onToolEnd = (payload: { name?: string; output?: unknown }) => {
      setToolCalls((prev) => {
        const next = [...prev];
        const index = next.findIndex(
          (toolCall) => toolCall.name === payload.name && toolCall.status === 'running'
        );

        if (index >= 0) {
          next[index] = {
            ...next[index],
            output: payload.output,
            status: 'success',
          };
          return next;
        }

        return [
          ...prev,
          {
            id: crypto.randomUUID(),
            name: payload.name || 'unknown-tool',
            output: payload.output,
            status: 'success',
          },
        ];
      });
      loadWorkbench(activeSessionId);
    };

    ipc.on('agent:token', onToken);
    ipc.on('agent:done', onDone);
    ipc.on('agent:error', onError);
    ipc.on('agent:tool-start', onToolStart);
    ipc.on('agent:tool-end', onToolEnd);
    ipc.on('approval:requested', onApprovalRequested);

    return () => {
      ipc.removeListener('agent:token', onToken);
      ipc.removeListener('agent:done', onDone);
      ipc.removeListener('agent:error', onError);
      ipc.removeListener('agent:tool-start', onToolStart);
      ipc.removeListener('agent:tool-end', onToolEnd);
      ipc.removeListener('approval:requested', onApprovalRequested);
    };
  }, [activeSessionId, loadWorkbench, scrollToBottom]);

  const handleSend = async (text: string) => {
    let sessionId = activeSessionId;

    if (!sessionId) {
      const title = text.slice(0, 30) + (text.length > 30 ? '...' : '');
      const session: Session = await ipc.invoke('session:create', title);
      sessionId = session.id;
      await refreshSessions();
      setActiveSessionId(sessionId);
    }

    setMessages((prev) => [
      ...prev,
      { id: crypto.randomUUID(), role: 'human', content: text },
    ]);
    setIsStreaming(true);
    setStreamingContent('');
    setToolCalls([]);
    loadWorkbench(sessionId);

    ipc.send('agent:send', { sessionId, message: text });
    setTimeout(scrollToBottom, 50);
  };

  const handleAbort = () => {
    ipc.send('agent:abort');
  };

  const handleNewChat = () => {
    setActiveSessionId(null);
    setMessages([]);
    setStreamingContent('');
    setToolCalls([]);
    setWorkbench(null);
    setIsStreaming(false);
    setIsActionCenterOpen(false);
  };

  const handleSelectSession = (id: string) => {
    if (isStreaming) return;
    setActiveSessionId(id);
    setToolCalls([]);
  };

  const handleOpenSettings = () => {
    ipc.invoke('settings:open');
  };

  const handleRenameSession = useCallback((sessionId: string, title: string) => {
    ipc.invoke('session:update-title', { sessionId, title }).then(async (updated: Session | null) => {
      if (!updated) {
        return;
      }

      await refreshSessions();
    });
  }, [refreshSessions]);

  const handleToggleSessionArchived = useCallback((sessionId: string, archived: boolean) => {
    ipc.invoke('session:set-archived', { sessionId, archived }).then(async () => {
      await refreshSessions();
    });
  }, [refreshSessions]);

  const handleDeleteSession = useCallback((sessionId: string) => {
    ipc.invoke('session:delete', sessionId).then(async () => {
      if (activeSessionId === sessionId) {
        setActiveSessionId(null);
        setMessages([]);
        setToolCalls([]);
        setWorkbench(null);
        setStreamingContent('');
        setIsStreaming(false);
      }

      await refreshSessions();
    });
  }, [activeSessionId, refreshSessions]);

  const handleExportSession = useCallback((sessionId: string) => {
    ipc.invoke('session:export', sessionId).catch((error: Error) => {
      setMessages((msgs) => [
        ...msgs,
        {
          id: crypto.randomUUID(),
          role: 'ai',
          content: `Error: ${error.message}`,
        },
      ]);
    });
  }, []);

  const handleOpenActionCenter = () => {
    setIsActionCenterOpen(true);
  };

  const handleCloseActionCenter = () => {
    setIsActionCenterOpen(false);
  };

  const handleApplyChange = useCallback((changeId: string) => {
    if (!activeSessionId) return;
    ipc.invoke('workbench:apply-change', { sessionId: activeSessionId, changeId }).then((snapshot: WorkbenchSnapshot) => {
      setWorkbench(snapshot);
    });
  }, [activeSessionId]);

  const handleRejectChange = useCallback((changeId: string) => {
    if (!activeSessionId) return;
    ipc.invoke('workbench:reject-change', { sessionId: activeSessionId, changeId }).then((snapshot: WorkbenchSnapshot) => {
      setWorkbench(snapshot);
    });
  }, [activeSessionId]);

  const handleResolveApproval = useCallback((requestId: string, decision: 'allow_once' | 'allow_session' | 'allow_always' | 'denied' | null) => {
    if (!activeSessionId || !decision) return;
    ipc.invoke('approval:resolve', { sessionId: activeSessionId, requestId, decision }).then((snapshot: WorkbenchSnapshot) => {
      setWorkbench(snapshot);
    });
  }, [activeSessionId]);

  const handleResumeTask = useCallback(() => {
    if (!activeSessionId || isStreaming) return;
    setIsStreaming(true);
    setStreamingContent('');
    setToolCalls([]);
    ipc.invoke('workbench:resume', activeSessionId).then(() => {
      loadWorkbench(activeSessionId);
    }).catch((error: Error) => {
      setIsStreaming(false);
      setMessages((msgs) => [
        ...msgs,
        {
          id: crypto.randomUUID(),
          role: 'ai',
          content: `Error: ${error.message}`,
        },
      ]);
    });
  }, [activeSessionId, isStreaming, loadWorkbench]);

  if (hasProvider === null) return null; // loading

  return (
    <div className="app-layout">
      <Sidebar
        sessions={sessions}
        activeSessionId={activeSessionId}
        onSelectSession={handleSelectSession}
        onNewChat={handleNewChat}
        onOpenSettings={handleOpenSettings}
        onRenameSession={handleRenameSession}
        onToggleSessionArchived={handleToggleSessionArchived}
        onDeleteSession={handleDeleteSession}
        onExportSession={handleExportSession}
      />
      <main className="chat-main">
        <section className="chat-header">
          <div>
            <div className="chat-header__eyebrow">Task Delivery</div>
            <h1>{activeSession?.title || 'New Task'}</h1>
            <p>{activeSession ? 'Conversation, results, and controls for the selected task.' : `${activeSessionsCount} active tasks available.`}</p>
          </div>
          <div className="chat-header__actions">
            <button className="chat-header__action" type="button" onClick={handleOpenActionCenter}>
              Actions {actionItemsCount > 0 ? `(${actionItemsCount})` : ''}
            </button>
          </div>
        </section>
        <section className="chat-shell">
          <div className="message-list" ref={messageListRef}>
            {messages.length === 0 && !isStreaming && (
              <div className="message-list__empty">Start a conversation</div>
            )}
            {messages.map((msg) => (
              <ChatMessage
                key={msg.id}
                role={msg.role}
                content={msg.content}
                toolCalls={msg.toolCalls}
              />
            ))}
            {isStreaming && streamingContent && (
              <ChatMessage
                role="ai"
                content={streamingContent}
                isStreaming
                toolCalls={toolCalls}
              />
            )}
          </div>
        </section>
        <ChatInput
          onSend={handleSend}
          onAbort={handleAbort}
          disabled={isStreaming}
          isStreaming={isStreaming}
        />
        {isActionCenterOpen ? (
          <WorkbenchPanel
            snapshot={workbench}
            toolCalls={toolCalls}
            onApplyChange={handleApplyChange}
            onRejectChange={handleRejectChange}
            onResolveApproval={handleResolveApproval}
            onResumeTask={handleResumeTask}
            canResume={!isStreaming}
            onClose={handleCloseActionCenter}
          />
        ) : null}
      </main>
    </div>
  );
}

export default App;
