/**
 * D-SITE-03: a system user's own sign-in sessions (P-SESS-01..03). A session is a portal_sessions
 * row (D-PQC-04); the site names it by the first 12 hex characters of its id hash, never the token.
 * The decisions here are pure; the routes read the caller's live sessions and delete by id hash.
 */
import type { StoredSession } from '../api/portal/session-store.js';

export const SESSION_ID_LENGTH = 12;

export interface SessionView {
    readonly id: string;
    readonly created_at_ms: number | null;
    readonly expires_at_ms: number;
    readonly current: boolean;
}

const createdMs = (s: StoredSession): number | null => {
    const iat = s.claims['iat'];
    return typeof iat === 'number' && Number.isFinite(iat) ? iat * 1000 : null;
};

/** P-SESS-01: the caller's live sessions, newest first; `current` marks the request's own. */
export function sessionViews(own: readonly StoredSession[], currentHash: string | null): SessionView[] {
    return own
        .map((s) => ({ id: s.idHash.slice(0, SESSION_ID_LENGTH), created_at_ms: createdMs(s), expires_at_ms: s.expiresAtMs, current: s.idHash === currentHash }))
        .sort((a, b) => b.expires_at_ms - a.expires_at_ms || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export type RevokeVerdict =
    | { readonly kind: 'revoke'; readonly idHash: string }
    | { readonly kind: 'refuse'; readonly status: 400 | 404 | 409; readonly error: 'invalid_session_id' | 'session_not_found' | 'session_id_ambiguous' };

const ID_RE = new RegExp(`^[0-9a-f]{${SESSION_ID_LENGTH}}$`);

/** P-SESS-02: which of the caller's own live sessions `id` names; never anyone else's. */
export function decideRevoke(own: readonly StoredSession[], id: string): RevokeVerdict {
    if (!ID_RE.test(id)) return { kind: 'refuse', status: 400, error: 'invalid_session_id' };
    const hits = own.filter((s) => s.idHash.startsWith(id));
    if (hits.length === 0) return { kind: 'refuse', status: 404, error: 'session_not_found' };
    if (hits.length > 1) return { kind: 'refuse', status: 409, error: 'session_id_ambiguous' };
    return { kind: 'revoke', idHash: hits[0]!.idHash };
}

/** P-SESS-03: every own session but the request's own. */
export function othersOf(own: readonly StoredSession[], currentHash: string | null): string[] {
    return own.filter((s) => s.idHash !== currentHash).map((s) => s.idHash);
}
