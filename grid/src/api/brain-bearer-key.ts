/**
 * D-PQC-06 (post-quantum plan P2, step 3b) — the ONE rule for which key a Brain's bearer token is
 * checked against (P-BRAINPQ-01, no downgrade). A Brain keeps its Ed25519 key and may bind an
 * ML-DSA-44 token key next to it (POST /api/v1/brain/token/register-pq). Once one is bound, the
 * Brain's tokens verify ONLY under it: an Ed25519 token from that Brain names a key the keyring
 * does not hold and is refused, so a forged classical signature opens nothing. Before then, its
 * tokens verify under its Ed25519 key as they always did. A bound key the Grid cannot read is no
 * key: the token is refused, never checked against the Ed25519 key instead (fail-closed).
 *
 * Used by every place that accepts a Brain's bearer token: tryDid and the operator-settings route.
 */
import { publicKeyring, roleAcceptsAlg, type Keyring } from '../crypto/suite.js';
import type { BrainTokenRecord } from '../db/stores/brain-token-store.js';

/** A token header that may be a Brain's bearer token (a peek, never a verdict). */
export function brainBearerAlg(alg: unknown): boolean {
    return roleAcceptsAlg('brain', alg) || roleAcceptsAlg('brain-token', alg);
}

/**
 * The keyring a Brain's bearer token must verify under, or null (refuse). D-SEC-13 (P-FIRSTKEY-03):
 * a Brain whose first key was allowed with a key code has its ML-DSA thumbprint pinned before that
 * key binds; until it binds, no token opens (never its Ed25519 tokens).
 */
export async function brainBearerKeyring(rec: Pick<BrainTokenRecord, 'publicKeyJwk' | 'pqPublicKeyJwk' | 'pqRebindKid'>): Promise<Omit<Keyring, 'signer'> | null> {
    if (rec.pqPublicKeyJwk !== undefined && rec.pqPublicKeyJwk !== null) return publicKeyring('brain-token', rec.pqPublicKeyJwk);
    if (typeof rec.pqRebindKid === 'string') return null;
    return publicKeyring('brain', rec.publicKeyJwk);
}

/** The text both signatures of a token-key binding cover (the Brain builds the same bytes). */
export const PQ_BIND_PURPOSE = 'noesis-brain-pq-key-v1';
/** How far a binding's issued_at may be from the Grid clock, in seconds. */
export const PQ_BIND_SKEW_S = 300;

export type PqBindVerdict =
    | { readonly kind: 'bind' }
    | { readonly kind: 'same' }
    | { readonly kind: 'refuse'; readonly status: number; readonly error: string };

/**
 * P-BRAINPQ-02, the decision itself (pure): may this request bind `pub` as the Brain's ML-DSA-44
 * token key? Only when it is fresh, the Brain is registered and not revoked, its bound Ed25519 key
 * signed the request (`edOk`) and the new key signed the same text (`pqOk`, possession). A key
 * already bound is replaced only by the one key a tier-5 Portal administrator allowed (D-PQC-08,
 * P-PQREBIND-02: `kid`, the new key's thumbprint, equals the allowance); the same key again is
 * `same` (idempotent), any other is refused. With no key bound yet, a pinned thumbprint (D-SEC-13,
 * P-FIRSTKEY-03: the first key was allowed with a key code) admits only that key.
 */
export function decidePqBind(i: {
    readonly rec: {
        readonly revoked: boolean;
        readonly pqPublicKeyJwk?: Record<string, unknown> | null;
        readonly pqRebindKid?: string | null;
    } | null;
    readonly nowS: number;
    readonly issuedAt: number;
    readonly edOk: boolean;
    readonly pqOk: boolean;
    readonly pub: string;
    /** The new key's RFC 7638 thumbprint. */
    readonly kid: string;
}): PqBindVerdict {
    if (!Number.isSafeInteger(i.issuedAt) || Math.abs(i.nowS - i.issuedAt) > PQ_BIND_SKEW_S) {
        return { kind: 'refuse', status: 401, error: 'stale_registration' };
    }
    if (!i.rec) return { kind: 'refuse', status: 403, error: 'brain_not_registered' };
    if (i.rec.revoked) return { kind: 'refuse', status: 403, error: 'brain_revoked' };
    if (!i.edOk) return { kind: 'refuse', status: 401, error: 'invalid_signature' };
    if (!i.pqOk) return { kind: 'refuse', status: 401, error: 'invalid_signature_pq' };
    const bound = i.rec.pqPublicKeyJwk;
    if (bound !== undefined && bound !== null) {
        if (bound['pub'] === i.pub) return { kind: 'same' };
        const allowed = i.rec.pqRebindKid;
        return typeof allowed === 'string' && allowed === i.kid
            ? { kind: 'bind' }
            : { kind: 'refuse', status: 409, error: 'pq_key_already_bound' };
    }
    const pinned = i.rec.pqRebindKid;
    if (typeof pinned === 'string' && pinned !== i.kid) return { kind: 'refuse', status: 409, error: 'pq_key_not_allowed' };
    return { kind: 'bind' };
}
