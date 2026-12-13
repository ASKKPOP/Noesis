/**
 * D-V3-48 Area B / Task B2 — the Nous proof-of-key challenge (Ruling R-B4).
 *
 * The border hands a Nous a single-use nonce that lives 120 s. The Nous signs
 * `challengeMessage(grid, did, nonce)` with its Brain key (Ed25519, the key the Grid holds in
 * brain_tokens). A nonce is bound to the DID it was issued for and is consumed by the first
 * attempt that presents it, whether that attempt's signature verifies or not, so a replayed
 * signed challenge is always refused.
 */
import { randomBytes } from 'node:crypto';
import { verifyDetached } from '../crypto/suite.js';

export const CHALLENGE_TTL_MS = 120_000;
/** Live nonces kept at most per DID and in all. When a DID already holds MAX_PER_DID live nonces,
 *  issuing a new one evicts that DID's oldest live nonce (FIFO) so an unauthenticated flood cannot
 *  lock out a legitimate Nous while keeping per-DID and global memory strictly bounded. */
export const MAX_PER_DID = 5;
export const MAX_OUTSTANDING = 10_000;

/** The exact bytes a Nous signs. */
export function challengeMessage(grid: string, did: string, nonce: string): Buffer {
    return Buffer.from(`noesis-immigration-challenge:${grid.toLowerCase()}:${did}:${nonce}`, 'utf8');
}

export class ChallengeStore {
    private readonly nonces = new Map<string, { did: string; expiresAt: number }>();

    constructor(private readonly now: () => number) {}

    /** A fresh nonce (FIFO-evicting this DID's oldest live nonce if at MAX_PER_DID), or null when
     *  the whole store is at MAX_OUTSTANDING and this DID has no slot to recycle. */
    issue(did: string): { nonce: string; expiresAt: number } | null {
        this.sweep(); // expired first
        let mine = 0;
        let oldestForDid: string | null = null;
        for (const [n, e] of this.nonces) {
            if (e.did === did) {
                if (oldestForDid === null) oldestForDid = n;
                mine++;
            }
        }
        if (mine >= MAX_PER_DID) {
            if (oldestForDid !== null) this.nonces.delete(oldestForDid);
        } else if (this.nonces.size >= MAX_OUTSTANDING) {
            return null;
        }
        if (this.nonces.size >= MAX_OUTSTANDING) return null;
        const nonce = randomBytes(32).toString('base64url');
        const expiresAt = this.now() + CHALLENGE_TTL_MS;
        this.nonces.set(nonce, { did, expiresAt });
        return { nonce, expiresAt };
    }

    /** True only for the first use of a live nonce issued for this DID. Any use consumes it. */
    consume(did: string, nonce: string): boolean {
        const entry = this.nonces.get(nonce);
        if (!entry) return false;
        this.nonces.delete(nonce);
        return entry.did === did && entry.expiresAt > this.now();
    }

    get size(): number { return this.nonces.size; }

    private sweep(): void {
        const now = this.now();
        for (const [n, e] of this.nonces) if (e.expiresAt <= now) this.nonces.delete(n);
    }
}

/** A Brain-key signature check against a public JWK (suite: crypto/suite.ts role `brain`). False on any error. */
export function verifyEd25519(publicKeyJwk: Record<string, unknown> | null | undefined, message: Buffer, sigB64url: string): boolean {
    return verifyDetached('brain', publicKeyJwk, message, sigB64url);
}

/**
 * Remembers what was used until it expires, so a signed message (a Brain-token registration
 * body) is accepted once. Bounded: a full guard refuses new keys rather than forgetting live ones.
 */
export class ReplayGuard {
    private readonly used = new Map<string, number>();
    constructor(private readonly now: () => number, private readonly max = 10_000) {}
    /** True the first time `key` is seen while it is live (until `untilMs`); false after, or when full. */
    firstUse(key: string, untilMs: number): boolean {
        const t = this.now();
        for (const [k, until] of this.used) if (until <= t) this.used.delete(k);
        if (this.used.has(key) || this.used.size >= this.max) return false;
        this.used.set(key, untilMs);
        return true;
    }
}
