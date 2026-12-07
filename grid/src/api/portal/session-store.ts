/**
 * Portal sessions as opaque ids (D-PQC-04, P-SESSION-01..03).
 *
 * A session cookie used to be an ES256 JWT. Anyone holding one ECDSA signature and its message can
 * recover the public key, so a quantum attacker who sees one cookie could forge every later session;
 * an ML-DSA JWT does not fit in a 4 KB cookie. A session is now 32 random bytes the Grid hands out
 * and looks up: nothing in the cookie is signed, so there is nothing to forge. The Grid keeps only
 * the SHA-256 of the token, so a copy of the table signs nobody in.
 *
 *   P-SESSION-01  a token is accepted only if this Grid created it and it has not expired or been revoked.
 *   P-SESSION-02  the claims returned are exactly the claims stored when it was created.
 *   P-SESSION-03  revoking a token (sign-out) ends it at once; other sessions are untouched.
 *
 * A signed-in person may also list and end their own sessions by id hash (D-SITE-03, P-SESS-01..03):
 * `listSessionsOf` and `revokeSessionHash` below; the decisions live in operator-services/sessions.ts.
 */

import { createHash, randomBytes } from 'node:crypto';

/** What a session carries: the person's DID and the like; `exp`/`iat` are set by the store. */
export type SessionClaims = Record<string, unknown>;

/** A token: the prefix, then 32 random bytes in base64url (43 characters). */
const PREFIX = 'ps1_';
const TOKEN_RE = /^ps1_[A-Za-z0-9_-]{43}$/;

export const SESSION_TTL_S = 24 * 60 * 60;

interface Row { claims: SessionClaims; expiresAtMs: number }

/** One stored session: the SHA-256 of its token, what it carries and when it ends. */
export interface StoredSession extends Row { idHash: string }

/** Where sessions live: MySQL on a Grid with a database, memory otherwise (tests, local runs). */
export interface SessionBackend {
    put(idHash: string, row: Row): Promise<void>;
    get(idHash: string): Promise<Row | null>;
    delete(idHash: string): Promise<void>;
    prune(nowMs: number): Promise<void>;
    /** The sessions whose claims name `did` and that end after `nowMs` (D-SITE-03). */
    listByDid(did: string, nowMs: number): Promise<StoredSession[]>;
}

export function memoryBackend(): SessionBackend {
    const rows = new Map<string, Row>();
    return {
        async put(h, r) { rows.set(h, { claims: structuredClone(r.claims), expiresAtMs: r.expiresAtMs }); },
        async get(h) { const r = rows.get(h); return r ? { claims: structuredClone(r.claims), expiresAtMs: r.expiresAtMs } : null; },
        async delete(h) { rows.delete(h); },
        async prune(now) { for (const [h, r] of rows) if (r.expiresAtMs <= now) rows.delete(h); },
        async listByDid(did, now) {
            return [...rows].filter(([, r]) => r.claims['did'] === did && r.expiresAtMs > now)
                .map(([idHash, r]) => ({ idHash, claims: structuredClone(r.claims), expiresAtMs: r.expiresAtMs }));
        },
    };
}

interface Pool { query(sql: string, params?: unknown[]): Promise<unknown> }

export function mysqlBackend(pool: Pool): SessionBackend {
    return {
        async put(h, r) {
            await pool.query(
                'INSERT INTO portal_sessions (id_hash, claims, expires_at_ms) VALUES (?, ?, ?)',
                [h, JSON.stringify(r.claims), r.expiresAtMs],
            );
        },
        async get(h) {
            const [rows] = (await pool.query(
                'SELECT claims, expires_at_ms FROM portal_sessions WHERE id_hash = ? LIMIT 1', [h],
            )) as [Array<{ claims: unknown; expires_at_ms: number | string }>, unknown];
            const r = rows[0];
            if (!r) return null;
            const claims = typeof r.claims === 'string' ? JSON.parse(r.claims) : r.claims;
            return { claims: claims as SessionClaims, expiresAtMs: Number(r.expires_at_ms) };
        },
        async delete(h) { await pool.query('DELETE FROM portal_sessions WHERE id_hash = ?', [h]); },
        async prune(now) { await pool.query('DELETE FROM portal_sessions WHERE expires_at_ms <= ? LIMIT 500', [now]); },
        async listByDid(did, now) {
            // Live rows are few (pruned as they end); the DID is read out of the stored claims.
            const [rows] = (await pool.query(
                `SELECT id_hash, claims, expires_at_ms FROM portal_sessions
                 WHERE expires_at_ms > ? AND JSON_UNQUOTE(JSON_EXTRACT(claims, '$.did')) = ?`,
                [now, did],
            )) as [Array<{ id_hash: string; claims: unknown; expires_at_ms: number | string }>, unknown];
            return rows.map((r) => ({
                idHash: r.id_hash,
                claims: (typeof r.claims === 'string' ? JSON.parse(r.claims) : r.claims) as SessionClaims,
                expiresAtMs: Number(r.expires_at_ms),
            }));
        },
    };
}

let backend: SessionBackend = memoryBackend();
let clock: () => number = () => Date.now();

/** Use this backend from now on (main.ts: MySQL when the Grid has a database). */
export function configureSessionStore(b: SessionBackend, now?: () => number): void {
    backend = b;
    if (now) clock = now;
}

const hashOf = (token: string): string => createHash('sha256').update(token, 'utf8').digest('hex');

export class SessionInvalidError extends Error {
    constructor() { super('session_invalid'); this.name = 'SessionInvalidError'; }
}

let creates = 0;

/** Start a session for `claims`, `ttlS` seconds long. Returns the cookie value. */
export async function createSession(claims: SessionClaims, ttlS: number = SESSION_TTL_S): Promise<string> {
    const now = clock();
    const token = PREFIX + randomBytes(32).toString('base64url');
    const iat = Math.floor(now / 1000);
    const stored = { ...claims, iat, exp: iat + ttlS };
    await backend.put(hashOf(token), { claims: stored, expiresAtMs: now + ttlS * 1000 });
    // Expired rows go now and then, never on the read path.
    if (++creates % 64 === 0) void backend.prune(now).catch(() => undefined);
    return token;
}

/** The session's claims (P-SESSION-01/02). Throws SessionInvalidError when it is not a live session. */
export async function readSession(token: unknown): Promise<{ payload: SessionClaims & { iat: number; exp: number } }> {
    if (typeof token !== 'string' || !TOKEN_RE.test(token)) throw new SessionInvalidError();
    const h = hashOf(token);
    const row = await backend.get(h);
    if (!row) throw new SessionInvalidError();
    if (row.expiresAtMs <= clock()) {
        await backend.delete(h).catch(() => undefined);
        throw new SessionInvalidError();
    }
    return { payload: row.claims as SessionClaims & { iat: number; exp: number } };
}

/** End a session (P-SESSION-03). Unknown or malformed tokens are ignored. */
export async function revokeSession(token: unknown): Promise<void> {
    if (typeof token !== 'string' || !TOKEN_RE.test(token)) return;
    await backend.delete(hashOf(token));
}

/** The id hash of a well-formed token, else null (the request's own session, D-SITE-03). */
export function sessionIdHashOf(token: unknown): string | null {
    return typeof token === 'string' && TOKEN_RE.test(token) ? hashOf(token) : null;
}

/** The live sessions of `did` (P-SESS-01). */
export async function listSessionsOf(did: string): Promise<StoredSession[]> {
    return backend.listByDid(did, clock());
}

/** End the session with this id hash (P-SESS-02). */
export async function revokeSessionHash(idHash: string): Promise<void> {
    await backend.delete(idHash);
}
