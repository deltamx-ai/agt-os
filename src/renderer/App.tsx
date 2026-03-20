import React, { useState, useEffect, useRef, useCallback } from 'react';
import ChatMessage from './components/ChatMessage';
import ChatInput from './components/ChatInput';
import Sidebar from './components/Sidebar';
import ProviderManager from './components/ProviderManager';
import './chat.css';

interface Message {
  id: string;
  role: 'human' | 'ai';
  content: string;
}

interface Session {
  id: string;
  title: string;
}

interface Provider {
  id: string;
  name: string;
  providerType: string;
  model: string;
  baseUrl?: string | null;
  isActive?: boolean | null;
}

// @ts-expect-error electron exposed via preload
const ipc = window.electron.ipcRenderer;

function App() {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamingContent, setStreamingContent] = useState('');
  const [hasProvider, setHasProvider] = useState<boolean | null>(null);
  const [isProviderManagerOpen, setIsProviderManagerOpen] = useState(false);
  const messageListRef = useRef<HTMLDivElement>(null);

  const scrollToBottom = useCallback(() => {
    if (messageListRef.current) {
      messageListRef.current.scrollTop = messageListRef.current.scrollHeight;
    }
  }, []);

  // Check if provider is configured
  useEffect(() => {
    ipc.invoke('provider:list').then((providers: unknown[]) => {
      setHasProvider(providers.length > 0);
    });
  }, []);

  // Load sessions
  useEffect(() => {
    ipc.invoke('session:list').then((list: Session[]) => {
      setSessions(list);
    });
  }, []);

  // Load messages when session changes
  useEffect(() => {
    if (!activeSessionId) return;
    ipc.invoke('session:messages', activeSessionId).then((msgs: Message[]) => {
      setMessages(msgs);
      setTimeout(scrollToBottom, 50);
    });
  }, [activeSessionId, scrollToBottom]);

  // Streaming event listeners
  useEffect(() => {
    const onToken = (text: string) => {
      setStreamingContent((prev) => prev + text);
      scrollToBottom();
    };

    const onDone = () => {
      setStreamingContent((prev) => {
        if (prev) {
          setMessages((msgs) => [
            ...msgs,
            { id: crypto.randomUUID(), role: 'ai', content: prev },
          ]);
        }
        return '';
      });
      setIsStreaming(false);
      setTimeout(scrollToBottom, 50);
    };

    const onError = (error: string) => {
      setStreamingContent('');
      setIsStreaming(false);
      setMessages((msgs) => [
        ...msgs,
        { id: crypto.randomUUID(), role: 'ai', content: `Error: ${error}` },
      ]);
    };

    ipc.on('agent:token', onToken);
    ipc.on('agent:done', onDone);
    ipc.on('agent:error', onError);

    return () => {
      ipc.removeListener('agent:token', onToken);
      ipc.removeListener('agent:done', onDone);
      ipc.removeListener('agent:error', onError);
    };
  }, [scrollToBottom]);

  const handleSend = async (text: string) => {
    let sessionId = activeSessionId;

    if (!sessionId) {
      const title = text.slice(0, 30) + (text.length > 30 ? '...' : '');
      const session: Session = await ipc.invoke('session:create', title);
      sessionId = session.id;
      setSessions((prev) => [session, ...prev]);
      setActiveSessionId(sessionId);
    }

    setMessages((prev) => [
      ...prev,
      { id: crypto.randomUUID(), role: 'human', content: text },
    ]);
    setIsStreaming(true);
    setStreamingContent('');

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
    setIsStreaming(false);
  };

  const handleSelectSession = (id: string) => {
    if (isStreaming) return;
    setActiveSessionId(id);
  };

  const handleProvidersChange = (providers: Provider[]) => {
    setHasProvider(providers.length > 0);
  };

  if (hasProvider === null) return null; // loading

  return (
    <div className="app-layout">
      <Sidebar
        sessions={sessions}
        activeSessionId={activeSessionId}
        onSelectSession={handleSelectSession}
        onNewChat={handleNewChat}
      />
      <main className="chat-main">
        <div className="chat-main__toolbar">
          <button
            className="chat-main__settings-btn"
            type="button"
            onClick={() => setIsProviderManagerOpen(true)}
          >
            Providers
          </button>
        </div>
        <div className="message-list" ref={messageListRef}>
          {messages.length === 0 && !isStreaming && (
            <div className="message-list__empty">Start a conversation</div>
          )}
          {messages.map((msg) => (
            <ChatMessage key={msg.id} role={msg.role} content={msg.content} />
          ))}
          {isStreaming && streamingContent && (
            <ChatMessage role="ai" content={streamingContent} isStreaming />
          )}
        </div>
        <ChatInput
          onSend={handleSend}
          onAbort={handleAbort}
          disabled={isStreaming}
          isStreaming={isStreaming}
        />
      </main>
      {(!hasProvider || isProviderManagerOpen) && (
        <ProviderManager
          onClose={hasProvider ? () => setIsProviderManagerOpen(false) : undefined}
          onProvidersChange={handleProvidersChange}
        />
      )}
    </div>
  );
}

export default App;
