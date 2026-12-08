/**
 * Sign-in hand-off store for the Nous app. One row per hand-off id, each living 5 minutes from
 * `start`: pending → ready (a Portal session completed it) → taken (the app read it once, row gone).
 * Pure and clock-injected; the routes in handoff.ts hold one instance per process.
 */

import { randomBytes } from 'node:crypto';
import type { SessionClaims } from './session-store.js';

type Row =
    | { state: 'pending'; expiresAtMs: number }
    | { state: 'ready'; claims: SessionClaims; expiresAtMs: number };

export type CompleteResult = 'ok' | 'unknown' | 'done';
export type TakeResult = { status: 'pending' } | { status: 'ready'; claims: SessionClaims } | { status: 'unknown' };

export interface HandoffStore {
    start(): string;
    complete(id: string, claims: SessionClaims): CompleteResult;
    take(id: string): TakeResult;
    size(): number;
}

export function createHandoffStore(now: () => number, ttlMs = 5 * 60_000): HandoffStore {
    const rows = new Map<string, Row>();

    /** The live row for `id`; an expired one is dropped and reads as absent. */
    const live = (id: string): Row | undefined => {
        const row = rows.get(id);
        if (row && row.expiresAtMs <= now()) {
            rows.delete(id);
            return undefined;
        }
        return row;
    };

    return {
        start() {
            const t = now();
            for (const [k, row] of rows) {
                if (row.expiresAtMs <= t) rows.delete(k);
            }
            const id = randomBytes(32).toString('base64url');
            rows.set(id, { state: 'pending', expiresAtMs: t + ttlMs });
            return id;
        },
        complete(id, claims) {
            const row = live(id);
            if (!row) return 'unknown';
            if (row.state === 'ready') return 'done';
            rows.set(id, { state: 'ready', claims, expiresAtMs: row.expiresAtMs });
            return 'ok';
        },
        take(id) {
            const row = live(id);
            if (!row) return { status: 'unknown' };
            if (row.state === 'pending') return { status: 'pending' };
            rows.delete(id);
            return { status: 'ready', claims: row.claims };
        },
        size() {
            return rows.size;
        },
    };
}
