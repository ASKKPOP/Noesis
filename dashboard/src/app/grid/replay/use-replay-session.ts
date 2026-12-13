/**
 * useReplaySession — fetches an audit chain slice and exposes target-tick state.
 *
 * Phase 13 (REPLAY-05 / D-13-04 / D-13-05).
 *
 * Fetches /api/v1/grid/audit?from=startTick&to=endTick ONCE on mount.
 * Does NOT call Date.now / setInterval / setTimeout / Math.random
 * (CI gate: scripts/check-wallclock-forbidden.mjs enforces this — D-13-04).
 *
 * All timing derives from the rewound chain's tick, never from wall-clock.
 */

export interface AuditEntry {
    id: number;
    eventType: string;
    actorDid: string;
    payload: unknown;
    prevHash: string;
    eventHash: string;
    createdAt: number;
}

export type ReplayState = {
    entries: AuditEntry[];
    targetTick: number;
};

export interface UseReplaySessionResult {
    entries: AuditEntry[];
    targetTick: number;
    setTargetTick: (t: number) => void;
    replayState: ReplayState | null;
    loading: boolean;
    error: string | null;
}

import { useState, useCallback, useMemo, useSyncExternalStore } from 'react';

interface ReplayFetchSnapshot {
    entries: AuditEntry[];
    loading: boolean;
    error: string | null;
}

function createReplaySessionStore(origin: string, startTick: number, endTick: number) {
    let state: ReplayFetchSnapshot = { entries: [], loading: true, error: null };
    const listeners = new Set<() => void>();
    const emit = () => { for (const l of listeners) l(); };

    return {
        subscribe(l: () => void): () => void {
            listeners.add(l);
            const ac = new AbortController();
            // Fetch audit slice ONCE on subscribe — no auto-refresh (D-13-04: no auto-play).
            void (async () => {
                try {
                    const url = `${origin}/api/v1/grid/audit?from=${startTick}&to=${endTick}`;
                    const res = await fetch(url, { signal: ac.signal, cache: 'no-store' });
                    if (ac.signal.aborted) return;
                    if (!res.ok) {
                        state = { entries: [], loading: false, error: `Audit fetch failed: HTTP ${res.status}` };
                        emit();
                        return;
                    }
                    const body = await res.json() as { entries?: AuditEntry[] };
                    if (ac.signal.aborted) return;
                    state = {
                        entries: Array.isArray(body.entries) ? body.entries : [],
                        loading: false,
                        error: null,
                    };
                    emit();
                } catch (err) {
                    if ((err as { name?: string }).name === 'AbortError') return;
                    state = { entries: [], loading: false, error: 'Audit fetch failed: network error' };
                    emit();
                }
            })();
            return () => {
                listeners.delete(l);
                ac.abort();
            };
        },
        getSnapshot: (): ReplayFetchSnapshot => state,
    };
}

export function useReplaySession(
    origin: string,
    startTick: number,
    endTick: number,
): UseReplaySessionResult {
    const [targetTick, setTargetTickState] = useState<number>(startTick);
    const store = useMemo(
        () => createReplaySessionStore(origin, startTick, endTick),
        [origin, startTick, endTick],
    );
    const { entries, loading, error } = useSyncExternalStore(
        store.subscribe,
        store.getSnapshot,
        store.getSnapshot,
    );

    const setTargetTick = useCallback((t: number) => {
        // Clamp to [startTick, endTick]
        const clamped = Math.max(startTick, Math.min(endTick, t));
        setTargetTickState(clamped);
    }, [startTick, endTick]);

    const replayState: ReplayState | null = entries.length > 0
        ? { entries, targetTick }
        : null;

    return { entries, targetTick, setTargetTick, replayState, loading, error };
}
