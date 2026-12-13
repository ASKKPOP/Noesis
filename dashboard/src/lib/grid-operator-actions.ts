/**
 * The operator actions on the Grid pages (D-V3-36), each the Grid's existing route. The session
 * cookie identifies the operator (systemFetch, credentials include); no tier header is sent; the
 * Grid checks the tier itself and records each action on the audit chain.
 */
import { isImmigrationRefusal } from './immigration-refusal';
import { gridOrigin, systemFetch, type SystemResult } from './system-api';
import { goSignIn } from './system-redirect';

export const setClock = (paused: boolean) =>
    systemFetch<{ ok: true; paused: boolean }>(`/api/v1/operator/clock/${paused ? 'pause' : 'resume'}`, { method: 'POST' });

export const setGridVisibility = (visibility: 'public' | 'private') =>
    systemFetch<{ ok: true; grid_id: string; visibility: 'public' | 'private'; changed: boolean }>(
        '/api/v1/operator/grid/visibility', { method: 'POST', json: { visibility } });

export interface MemoryEntry { timestamp: string; kind: string; summary: string }

export const queryMemory = (did: string, query: string, limit?: number) =>
    systemFetch<{ entries: MemoryEntry[] }>(`/api/v1/operator/nous/${encodeURIComponent(did)}/memory/query`, {
        method: 'POST', json: limit === undefined ? { query } : { query, limit },
    });

/**
 * POST /api/v1/operator/replay/export: the audit slice [start, end] (the Grid reads both as audit
 * entry numbers) as a tarball. The answer is bytes, not JSON, so this reads it as a Blob.
 */
export async function exportReplay(startTick: number, endTick: number): Promise<SystemResult<{ blob: Blob; filename: string }>> {
    let resp: Response;
    try {
        resp = await fetch(`${gridOrigin()}/api/v1/operator/replay/export`, {
            method: 'POST',
            credentials: 'include',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ start_tick: startTick, end_tick: endTick }),
        });
    } catch {
        return { ok: false, status: 0, error: 'network' };
    }
    if (!resp.ok) {
        let body: unknown = null;
        try {
            body = await resp.json();
        } catch { /* not JSON */ }
        const error = typeof (body as { error?: unknown } | null)?.error === 'string'
            ? (body as { error: string }).error
            : `http_${resp.status}`;
        if (resp.status === 401 && !isImmigrationRefusal(401, body) && typeof window !== 'undefined') goSignIn();
        return { ok: false, status: resp.status, error };
    }
    return { ok: true, data: { blob: await resp.blob(), filename: `replay-${startTick}-${endTick}.tar` } };
}

/** What an action's refusal means, in words. */
export function actionRefusalText(status: number, error: string): string {
    switch (error) {
        case 'tier_too_low': return 'Your permission level is too low for this.';
        case 'not_operator': return 'Only a system user can do this.';
        case 'unknown_nous': return 'This Nous has no Brain running on this Grid.';
        case 'brain_unavailable': return 'The Nous\'s Brain did not answer. Try again later.';
        case 'gone': return 'This Nous was deleted.';
        case 'empty_slice': return 'There are no audit entries in that range.';
        case 'invalid_start_tick': return 'The start must be a whole number, 0 or more.';
        case 'invalid_end_tick': return 'The end must be a whole number, no smaller than the start.';
        case 'grid_registry_unavailable': return 'The Grid list is not available on this Grid.';
        default: return status === 0 ? 'The Grid did not answer.' : `The Grid refused (${error}).`;
    }
}
