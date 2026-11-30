/**
 * D-V3-48 Area B / Task B2 — the Nous proof-of-key challenge (Ruling R-B4).
 *
 * The border hands a Nous a single-use nonce that lives 120 s. The Nous signs
 * `challengeMessage(grid, did, nonce)` with its Brain key (Ed25519, the key the Grid holds in
 * brain_tokens). A nonce is bound to the DID it was issued for and is consumed by the first
 * attempt that presents it, whether that attempt's signature verifies or not, so a replayed
 * signed challenge is always refused.
 */
import { randomBytes, createPublicKey, verify as cryptoVerify } from 'node:crypto';

export const CHALLENGE_TTL_MS = 120_000;
/** Outstanding nonces kept at most; the oldest is dropped beyond this (memory bound). */
export const MAX_OUTSTANDING = 10_000;

/** The exact bytes a Nous signs. */
export function challengeMessage(grid: string, did: string, nonce: string): Buffer {
    return Buffer.from(`noesis-immigration-challenge:${grid.toLowerCase()}:${did}:${nonce}`, 'utf8');
}

export class ChallengeStore {
    private readonly nonces = new Map<string, { did: string; expiresAt: number }>();

    constructor(private readonly now: () => number) {}

    issue(did: string): { nonce: string; expiresAt: number } {
        this.sweep();
        const nonce = randomBytes(32).toString('base64url');
        const expiresAt = this.now() + CHALLENGE_TTL_MS;
        this.nonces.set(nonce, { did, expiresAt });
        while (this.nonces.size > MAX_OUTSTANDING) {
            const oldest = this.nonces.keys().next().value as string;
            this.nonces.delete(oldest);
        }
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

/** Ed25519 signature check against a public JWK {kty:'OKP', crv:'Ed25519', x}. False on any error. */
export function verifyEd25519(publicKeyJwk: Record<string, unknown> | null | undefined, message: Buffer, sigB64url: string): boolean {
    try {
        if (!publicKeyJwk || publicKeyJwk['kty'] !== 'OKP' || publicKeyJwk['crv'] !== 'Ed25519' || typeof publicKeyJwk['x'] !== 'string') return false;
        if (typeof sigB64url !== 'string' || sigB64url.length === 0 || sigB64url.length > 200) return false;
        const key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: publicKeyJwk['x'] }, format: 'jwk' });
        return cryptoVerify(null, message, key, Buffer.from(sigB64url, 'base64url'));
    } catch {
        return false;
    }
}
