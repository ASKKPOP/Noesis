'use client';

import { useState, useSyncExternalStore } from 'react';
import { useSearchParams } from 'next/navigation';
import NousSidebar from './NousSidebar';
import ConversationPane from './ConversationPane';
import { readThread, postMessage } from '@/lib/api/conversation';
import { threadToMessages, toNousDid } from './thread';
import { InsideGridNotice } from '@/components/immigration/InsideGridNotice';
import { responseIsRefusal } from '@/lib/immigration-refusal';
import { VISITOR_REPLIES_OPEN } from '@/lib/visitor-chat';

export interface Message {
    role: 'nous' | 'user' | 'system';
    content: string;
    id: string;
}

const MSG_CAP = 50;
const POLL_MS = 15_000;
/** While a message is waiting on the Nous's own Brain, look for the answer more often. */
const POLL_WAITING_MS = 4_000;
const gridBase = process.env.NEXT_PUBLIC_GRID_ORIGIN ?? 'http://localhost:8080';

interface ChatSnapshot {
    selectedNousId: string | null;
    messages: Message[];
    isLoading: boolean;
    error: string | null;
    /** D-V3-48: the border refused this inside route (immigration_required). */
    refused: boolean;
}

function createChatStore(initialNous: string | null) {
    let state: ChatSnapshot = {
        selectedNousId: null,
        messages: [],
        isLoading: false,
        error: null,
        refused: false,
    };
    let serverCount = 0;
    let awaitingBrain = false;
    let started = false;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let pollIntervalMs = POLL_MS;
    const listeners = new Set<() => void>();

    const set = (next: Partial<ChatSnapshot>) => {
        state = { ...state, ...next };
        for (const l of listeners) l();
    };

    function clearPoll(): void {
        if (pollTimer !== null) {
            clearInterval(pollTimer);
            pollTimer = null;
        }
    }

    function syncPoll(): void {
        clearPoll();
        if (listeners.size === 0 || !state.selectedNousId) return;
        const targetMs = awaitingBrain ? POLL_WAITING_MS : POLL_MS;
        pollIntervalMs = targetMs;
        pollTimer = setInterval(() => {
            const active = state.selectedNousId;
            if (!active || state.isLoading) return;
            void readThread(toNousDid(active)).then((read) => {
                if (state.selectedNousId !== active) return;
                if (read.refused) { set({ refused: true }); return; }
                const thread = read.messages;
                if (thread.length > serverCount) {
                    serverCount = thread.length;
                    awaitingBrain = false;
                    set({ messages: threadToMessages(thread) });
                    if (pollIntervalMs !== POLL_MS) syncPoll();
                }
            });
        }, targetMs);
    }

    async function fireGreeting(nousId: string): Promise<void> {
        set({ isLoading: true, error: null });
        try {
            const res = await fetch(`${gridBase}/api/v1/portal/chat/nous/${nousId}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({ messages: [] }),
            });
            if (await responseIsRefusal(res)) { set({ refused: true }); return; }
            if (res.status === 202) return; // the Nous's own Brain is connected — no scripted greeting
            if (!res.ok) throw new Error('llm_unavailable');
            const data = await res.json() as { reply: string; done: boolean };
            const greetingMsg: Message = {
                role: 'nous',
                content: data.reply,
                id: `nous-${Date.now()}`,
            };
            set({ messages: [greetingMsg] });
        } catch {
            const nousName = nousId.charAt(0).toUpperCase() + nousId.slice(1);
            set({ error: `${nousName} is unavailable right now — please try again.` });
        } finally {
            set({ isLoading: false });
        }
    }

    function selectNous(nousId: string): void {
        serverCount = 0;
        awaitingBrain = false;
        set({ selectedNousId: nousId, error: null, refused: false, messages: [] });
        syncPoll();
        void readThread(toNousDid(nousId)).then((read) => {
            if (state.selectedNousId !== nousId) return;
            if (read.refused) { set({ refused: true }); return; }
            const thread = read.messages;
            serverCount = thread.length;
            // D-04 + Pitfall 4: Fire greeting ONLY when conversation is genuinely empty
            if (thread.length === 0) { if (VISITOR_REPLIES_OPEN) void fireGreeting(nousId); }
            else set({ messages: threadToMessages(thread) });
        });
    }

    async function sendMessage(text: string): Promise<void> {
        const selectedNousId = state.selectedNousId;
        if (!selectedNousId || state.isLoading) return;
        const nousName = selectedNousId.charAt(0).toUpperCase() + selectedNousId.slice(1);
        const userMsg: Message = { role: 'user', content: text, id: `user-${Date.now()}` };
        const updatedMessages = [...state.messages, userMsg];
        set({ messages: updatedMessages, isLoading: true, error: null });

        // 1. Persist the human turn first — it must not depend on a live reply.
        const saved = await postMessage(toNousDid(selectedNousId), text);
        if (saved.refused) { set({ refused: true, isLoading: false }); return; }
        if (!saved.ok) {
            set({ error: 'Your message was not saved. Sign in again and retry.', isLoading: false });
            return;
        }
        serverCount += 1;

        // 2. Ask for a live reply. The route persists it; if nothing answers now,
        //    the message stays delivered and the poll shows the reply when it comes.
        try {
            const llmMessages = updatedMessages
                .filter(m => m.role !== 'system')
                .slice(-MSG_CAP)
                .map(m => ({ role: m.role === 'nous' ? 'assistant' : 'user', content: m.content }));
            const res = await fetch(`${gridBase}/api/v1/portal/chat/nous/${selectedNousId}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({ messages: llmMessages }),
            });
            if (await responseIsRefusal(res)) { set({ refused: true }); return; }
            if (res.status === 202) {
                // The Nous's own Brain is connected and will answer in the thread.
                awaitingBrain = true;
                set({
                    messages: [...updatedMessages, {
                        role: 'system', content: `Delivered. ${nousName} is awake and will answer here.`, id: `sys-${Date.now()}`,
                    }],
                });
                syncPoll();
                return;
            }
            if (!res.ok) throw new Error('llm_unavailable');
            const data = await res.json() as { reply: string; done: boolean };
            serverCount += 1;
            set({ messages: [...updatedMessages, { role: 'nous', content: data.reply, id: `nous-${Date.now()}` }] });
        } catch {
            set({
                messages: [...updatedMessages, {
                    role: 'system',
                    content: `Delivered. ${nousName} is not answering right now and will see this on waking.`,
                    id: `sys-${Date.now()}`,
                }],
            });
        } finally {
            set({ isLoading: false });
        }
    }

    return {
        subscribe(l: () => void): () => void {
            listeners.add(l);
            if (!started) {
                started = true;
                // ?nous= param pre-selection (D-13 / D-01)
                if (initialNous && ['sophia', 'hermes', 'themis'].includes(initialNous)) {
                    selectNous(initialNous);
                }
            } else {
                syncPoll();
            }
            return () => {
                listeners.delete(l);
                if (listeners.size === 0) clearPoll();
            };
        },
        getSnapshot: (): ChatSnapshot => state,
        selectNous,
        sendMessage,
    };
}

export default function ChatPage() {
    const searchParams = useSearchParams();
    const [store] = useState(() => createChatStore(searchParams.get('nous')));
    const { selectedNousId, messages, isLoading, error, refused } = useSyncExternalStore(
        store.subscribe,
        store.getSnapshot,
        store.getSnapshot,
    );

    // Chat page root — CRITICAL: height: 100% + overflow: hidden (Pitfall 2)
    return (
        <div style={{
            display: 'flex',
            flexDirection: 'row',
            height: '100%',
            overflow: 'hidden',
        }}>
            <NousSidebar selectedNousId={selectedNousId} onSelect={store.selectNous} />
            {refused ? (
                <div style={{ flex: 1, padding: 24 }}><InsideGridNotice /></div>
            ) : (
                <ConversationPane
                    selectedNousId={selectedNousId}
                    messages={messages}
                    isLoading={isLoading}
                    error={error}
                    onSend={store.sendMessage}
                />
            )}
        </div>
    );
}
