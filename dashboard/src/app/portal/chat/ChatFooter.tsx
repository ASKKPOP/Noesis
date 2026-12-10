'use client';

import { useState } from 'react';
import ChatInput from './ChatInput';

interface ChatFooterProps {
    selectedNousId: string | null;
    onSend: (text: string) => void;
    isLoading: boolean;
}

export default function ChatFooter({ selectedNousId, onSend, isLoading }: ChatFooterProps) {
    const [inputText, setInputText] = useState('');

    function handleSubmit() {
        const text = inputText.trim();
        if (!text || isLoading || !selectedNousId) return;
        setInputText('');
        onSend(text);
    }

    const disabled = isLoading || !selectedNousId;

    return (
        <div style={{
            padding: '12px 16px',
            display: 'flex',
            gap: 8,
            alignItems: 'flex-end',
            background: 'var(--parchment)',
            borderTop: '1px solid var(--rule)',
            flexShrink: 0,
            position: 'relative',
        }}>
            {/* Chat input */}
            <ChatInput
                value={inputText}
                onChange={setInputText}
                onSubmit={handleSubmit}
                disabled={disabled}
                placeholder={selectedNousId ? 'Write a message…' : 'Select a Nous to begin…'}
            />

            {/* Send button */}
            <button
                onClick={handleSubmit}
                disabled={disabled || !inputText.trim()}
                aria-label="Send message"
                style={{
                    width: 44,
                    height: 44,
                    borderRadius: 8,
                    border: 'none',
                    background: disabled || !inputText.trim() ? 'rgba(184,84,47,0.35)' : 'var(--terracotta-2)',
                    color: 'var(--on-accent)',
                    cursor: disabled || !inputText.trim() ? 'not-allowed' : 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                    transition: 'background 0.12s',
                }}
            >
                <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 12 3.269 3.125A59.769 59.769 0 0 1 21.485 12 59.768 59.768 0 0 1 3.27 20.875L5.999 12Zm0 0h7.5" />
                </svg>
            </button>
        </div>
    );
}
