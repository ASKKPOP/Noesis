/**
 * D-V3-48 Area B / Task B1 — the visitor pass (Ruling R-B2); an opaque id since D-PQC-05.
 *
 * A pass is a row in immigration_passes {pass id, existence-DID, grid, issued, expires, revoked,
 * basis}, 24 h by default, so it can be revoked. A person carries its token in the httpOnly cookie
 * `noesis_pass`; a Nous's Brain carries nothing — its pass is found by its DID (R-B1, `hasLivePass`).
 *
 * The token is `pp1_<pass id>_<32 random bytes, base64url>`; the row keeps only its SHA-256
 * (`token_hash`, migration 94). Nothing in it is signed (it used to be a JWT under the Grid's pass
 * key): only this Grid ever checks a pass, and it already had to read the row, so a signature only
 * added a key that a quantum computer could break (P-PASS-01..03).
 *
 * verifyPass returns null for anything that is not a live pass of THIS Grid: a malformed token, an
 * unknown pass id, a token whose hash is not the row's (guessed, tampered, or issued before
 * D-PQC-05), another Grid's pass, an expired or revoked pass, or any store error (fail-closed).
 */
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { EXISTENCE_DID_RE } from '../util/id-patterns.js';
import type { PassBasis, PassStore } from './pass-store.js';

export const PASS_COOKIE = 'noesis_pass';
export const DEFAULT_PASS_TTL_MS = 24 * 60 * 60 * 1000;
const TOKEN_RE = /^pp1_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})_[A-Za-z0-9_-]{43}$/;

/** The SHA-256 (hex) of a pass token: what immigration_passes keeps. */
export const passTokenHash = (token: string): string => createHash('sha256').update(token, 'utf8').digest('hex');

export interface PassService {
    /** basis 'citizen': a citizen person's pass — valid only while the holder stays a citizen here. */
    issuePass(did: string, grid: string, basis?: PassBasis): Promise<{ token: string; pid: string; expiresAt: number }>;
    verifyPass(token: string): Promise<{ did: string; pid: string; basis: PassBasis } | null>;
    revokePass(pid: string): Promise<void>;
    /** Revoke every live VISITOR pass the DID holds here (on naturalisation). Returns how many. Throws on store error. */
    revokeVisitorPasses(did: string): Promise<number>;
    /** R-B1: the DID holds a live VISITOR pass of this Grid (a Brain's pass, found by its DID). Throws on store error. */
    hasLivePass(did: string): Promise<boolean>;
    /** P-IMMINFO-01: how many distinct DIDs hold a live VISITOR pass of this Grid now. Throws on store error. */
    visitorsPresent(): Promise<number>;
}

export function createPassService(deps: {
    readonly gridName: string;
    readonly store: PassStore;
    readonly now: () => number;
    readonly ttlMs?: number;
    /** Called once for each pass actually revoked (the border audits immigration.pass_revoked). */
    readonly onRevoked?: (row: import('./pass-store.js').PassRow) => void;
}): PassService {
    const grid = deps.gridName.toLowerCase();
    const ttl = deps.ttlMs ?? DEFAULT_PASS_TTL_MS;
    return {
        async issuePass(did, gridArg, basis = 'visitor') {
            if (typeof did !== 'string' || !EXISTENCE_DID_RE.test(did)) throw new Error('invalid_did');
            if (gridArg.toLowerCase() !== grid) throw new Error('wrong_grid');
            const issuedAt = deps.now();
            const expiresAt = issuedAt + ttl;
            const pid = randomUUID();
            const token = `pp1_${pid}_${randomBytes(32).toString('base64url')}`;
            await deps.store.insert({
                passId: pid, existenceDid: did, gridName: grid, issuedAt, expiresAt, revokedAt: null, basis,
                tokenHash: passTokenHash(token),
            });
            return { token, pid, expiresAt };
        },

        async verifyPass(token) {
            if (typeof token !== 'string') return null;
            const m = TOKEN_RE.exec(token);
            if (!m) return null;
            const pid = m[1]!;
            try {
                const row = await deps.store.get(pid);
                if (!row || row.tokenHash === null || row.gridName !== grid) return null;
                if (!timingSafeEqual(Buffer.from(passTokenHash(token), 'hex'), Buffer.from(row.tokenHash, 'hex'))) return null;
                if (!EXISTENCE_DID_RE.test(row.existenceDid)) return null;
                if (row.revokedAt !== null || row.expiresAt <= deps.now()) return null;
                return { did: row.existenceDid, pid, basis: row.basis };
            } catch {
                return null; // the store failed (or a stored hash is not 64 hex): no pass.
            }
        },

        async revokePass(pid) {
            const row = await deps.store.get(pid);
            if (!row || row.gridName !== grid) return;
            if (await deps.store.revoke(pid, deps.now())) deps.onRevoked?.(row);
        },

        async revokeVisitorPasses(did) {
            let n = 0;
            for (const row of await deps.store.liveFor(did, grid, deps.now())) {
                if (row.basis !== 'visitor') continue;
                if (await deps.store.revoke(row.passId, deps.now())) { deps.onRevoked?.(row); n++; }
            }
            return n;
        },

        async hasLivePass(did) {
            return (await deps.store.liveFor(did, grid, deps.now())).some((r) => r.basis === 'visitor');
        },

        visitorsPresent() {
            return deps.store.countVisitorsPresent(grid, deps.now());
        },
    };
}
