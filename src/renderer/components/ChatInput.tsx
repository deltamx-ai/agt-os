import React, { useState, useRef } from 'react';

interface ChatInputProps {
  onSend: (message: string) => void;
  onAbort: () => void;
  disabled: boolean;
  isStreaming: boolean;
}

function ChatInput({ onSend, onAbort, disabled, isStreaming }: ChatInputProps) {
  const [text, setText] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const handleSend = () => {
    const trimmed = text.trim();
    if (!trimmed || disabled) return;
    onSend(trimmed);
    setText('');
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleInput = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setText(e.target.value);
    const el = e.target;
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, 200) + 'px';
  };

  return (
    <div className="chat-input">
      <textarea
        ref={textareaRef}
        className="chat-input__textarea"
        value={text}
        onChange={handleInput}
        onKeyDown={handleKeyDown}
        placeholder="Type a message..."
        rows={1}
        disabled={disabled}
      />
      {isStreaming ? (
        <button className="chat-input__btn chat-input__btn--stop" onClick={onAbort}>
          Stop
        </button>
      ) : (
        <button
          className="chat-input__btn"
          onClick={handleSend}
          disabled={!text.trim()}
        >
          Send
        </button>
      )}
    </div>
  );
}

export default ChatInput;
