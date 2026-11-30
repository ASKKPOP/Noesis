/**
 * O3 Forest / O2c-b — client for the human↔Nous PERSISTENT conversation.
 *
 * Talks to the Portal-session-authed grid routes (credentials: 'include' sends the
 * session cookie cross-origin to api.<host>). Persists across reloads/devices,
 * unlike the transient /portal/chat path.
 */
import { responseIsRefusal } from '@/lib/immigration-refusal';

const GRID_ORIGIN = process.env.NEXT_PUBLIC_GRID_ORIGIN ?? 'http://localhost:8080';

export interface ConvMessage {
    message_id: string;
    sender: 'human' | 'nous';
    text: string;
    tick: number;
}

/** D-V3-48: the thread, or `refused` when the border refused this inside route. [] on any other error. */
export async function readThread(nousId: string): Promise<{ refused: true } | { refused: false; messages: ConvMessage[] }> {
    try {
        const res = await fetch(`${GRID_ORIGIN}/api/v1/portal/conversation/${encodeURIComponent(nousId)}`, {
            credentials: 'include', cache: 'no-store',
        });
        if (await responseIsRefusal(res)) return { refused: true };
        if (!res.ok) return { refused: false, messages: [] };
        const body = (await res.json()) as { messages?: ConvMessage[] };
        return { refused: false, messages: Array.isArray(body.messages) ? body.messages : [] };
    } catch { return { refused: false, messages: [] }; }
}

/** Persist a human message to a Nous. Returns { ok, message_id? }. */
export async function postMessage(nousId: string, text: string): Promise<{ ok: boolean; message_id?: string; refused?: true }> {
    try {
        const res = await fetch(`${GRID_ORIGIN}/api/v1/portal/conversation/${encodeURIComponent(nousId)}/messages`, {
            method: 'POST', credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text }),
        });
        if (await responseIsRefusal(res)) return { ok: false, refused: true }; // D-V3-48
        if (!res.ok) return { ok: false };
        return (await res.json()) as { ok: boolean; message_id?: string };
    } catch { return { ok: false }; }
}
