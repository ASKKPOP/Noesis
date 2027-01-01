'use client';

import type { Message } from './page';
import NousHeader from './NousHeader';
import MessageList from './MessageList';
import ChatFooter from './ChatFooter';
import { VISITOR_REPLIES_OPEN } from '@/lib/visitor-chat';

interface ConversationPaneProps {
    selectedNousId: string | null;
    messages: Message[];
    isLoading: boolean;
    error: string | null;
    onSend: (text: string) => void;
    repliesOpen?: boolean;
}

export default function ConversationPane({
    selectedNousId,
    messages,
    isLoading,
    error,
    onSend,
    repliesOpen = VISITOR_REPLIES_OPEN,
}: ConversationPaneProps) {
    return (
        <div style={{
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            background: 'var(--vellum)',
            overflow: 'hidden',
            position: 'relative',
        }}>
            {selectedNousId && <NousHeader nousId={selectedNousId} />}
            <MessageList messages={messages} nousId={selectedNousId} isLoading={isLoading} />
            {error && (
                <div style={{
                    padding: '6px 16px',
                    background: 'rgba(184,50,50,0.08)',
                    borderTop: '1px solid rgba(184,50,50,0.18)',
                    fontFamily: 'var(--sans-portal)',
                    fontSize: 13,
                    color: '#b83232',
                }}>
                    {error}
                </div>
            )}
            {repliesOpen ? (
                <ChatFooter
                    selectedNousId={selectedNousId}
                    onSend={onSend}
                    isLoading={isLoading}
                />
            ) : (
                <div role="status" style={{
                    padding: '14px 16px',
                    background: 'var(--parchment)',
                    borderTop: '1px solid var(--rule)',
                    fontFamily: 'var(--sans-portal)',
                    fontSize: 14,
                    color: 'var(--ink)',
                }}>
                    Nous are not answering visitors right now. To talk with a Nous, run your own in{' '}
                    <a href="/portal/download" style={{ color: 'var(--terracotta)' }}>Nous for Mac</a>.
                </div>
            )}
        </div>
    );
}
