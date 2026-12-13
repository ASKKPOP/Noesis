/**
 * Sign-in hand-off to the Nous app (D-EMBED-02). The app opens /portal/auth?handoff=<id>&next=…;
 * once the person is signed in here, the Portal completes the hand-off with the browser's session
 * and the app, polling the Grid, receives a session of its own (grid/src/api/portal/handoff.ts).
 */

/** Same shape as the Grid's HANDOFF_ID_RE (grid/src/util/id-patterns.ts): 32 random bytes, base64url. */
const HANDOFF_ID = /^[A-Za-z0-9_-]{43}$/;

export type HandoffResult = 'done' | 'unauthorized' | 'unknown' | 'already' | 'error';

/** The hand-off id in a query string, or null when there is none or it is not an id. */
export function parseHandoff(search: string): string | null {
    const id = new URLSearchParams(search).get('handoff');
    return id !== null && HANDOFF_ID.test(id) ? id : null;
}

/**
 * Resolve the hand-off id for the current page load (P-HANDOFF-02).
 * On `system.<domain>` (`systemHost === true`), hand-off is disabled completely so operators can
 * never be phished via `system.<domain>/portal/auth?handoff=<id>`.
 */
export function resolveHandoffParam(search: string, systemHost: boolean): string | null {
    return systemHost ? null : parseHandoff(search);
}

/** The sign-in page again, carrying the hand-off: where a sign-in that leaves the page returns to. */
export function handoffReturn(id: string, next: string): string {
    return `/portal/auth?handoff=${id}&next=${encodeURIComponent(next)}`;
}

const BY_STATUS: Record<number, HandoffResult> = { 401: 'unauthorized', 404: 'unknown', 409: 'already' };

/** Complete a hand-off with this browser's Grid session. */
export async function completeHandoff(grid: string, id: string, fetchImpl: typeof fetch = fetch): Promise<HandoffResult> {
    try {
        const res = await fetchImpl(`${grid}/api/v1/portal/auth/handoff/complete`, {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ handoff: id }),
        });
        if (res.ok) return 'done';
        return BY_STATUS[res.status] ?? 'error';
    } catch {
        return 'error';
    }
}
