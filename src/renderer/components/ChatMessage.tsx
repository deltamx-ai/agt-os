import React from 'react';

interface ChatMessageProps {
  role: 'human' | 'ai';
  content: string;
  isStreaming?: boolean;
}

function ChatMessage({ role, content, isStreaming }: ChatMessageProps) {
  return (
    <div className={`chat-message chat-message--${role}`}>
      <div className="chat-message__label">
        {role === 'human' ? 'You' : 'AI'}
      </div>
      <div className="chat-message__content">
        {content}
        {isStreaming && <span className="chat-cursor" />}
      </div>
    </div>
  );
}

export default ChatMessage;
