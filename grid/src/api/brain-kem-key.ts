/**
 * D-PQC-09 (post-quantum plan P3) — a Brain's ML-KEM-768 key, the rules as pure functions.
 *
 * `decideKemBind` (P-KEMPQ-03): the register-kem request binds the key once, only when it is fresh
 * and signed by the Brain's bound Ed25519 key — and by its ML-DSA-44 token key too once that one is
 * bound (D-PQC-06), so a classical forgery alone cannot bind it. The same key again is accepted;
 * another key is refused 409 for good (no rebind path yet: a Brain that loses `brain-kem.key` stays
 * unreadable to hybrid senders until an administrator path like D-PQC-08 exists — open item).
 * A KEM key cannot sign, so there is no proof of possession: a Brain that binds a key it does not
 * hold only makes mail to itself unreadable to itself; nobody else's mail changes.
 * D-SEC-13 (P-FIRSTKEY-03): a row whose first key came in with a pinned ML-DSA thumbprint
 * (`pqRebindKid` with no ML-DSA key bound yet) binds no KEM key until that ML-DSA key is bound —
 * 409 `pq_key_not_bound` — so whoever breaks Ed25519 cannot fix the KEM key of such a Nous first.
 * The Brains bind the ML-DSA key before the KEM key, so an honest Brain never meets this answer.
 *
 * `whisperRelayVerdict` / `p2pRelayVerdict` (P-KEMPQ-04): no downgrade at the relay. To a Brain with
 * a bound KEM key the Grid relays only a hybrid blob (whisper envelope version 2 with the `NWv2`
 * shape; a P2P blob with the `NPv2` shape) and refuses anything else 400 `hybrid_required`. To a
 * Brain without one, everything is relayed as before (P-KEMPQ-05). The Grid never opens a blob.
 *
 * Properties P-KEMPQ-03..05 (verification/PROPERTIES.md); TLA+ verification/tla/HybridKem.tla;
 * Lean verification/lean/Verification/HybridKem.lean.
 */
import { isP2pV2, isWhisperV2 } from '../whisper/hybrid.js';

export const KEM_BIND_PURPOSE = 'noesis-brain-kem-key-v1';
/** How far `issued_at` may be from the Grid's clock (seconds), as for register-pq. */
export const KEM_BIND_SKEW_S = 300;

export type KemBindVerdict =
    | { kind: 'bind' }
    | { kind: 'same' }
    | { kind: 'refuse'; status: 401 | 403 | 409; error: string };

export function decideKemBind(i: {
    readonly rec: {
        readonly revoked: boolean;
        readonly pqPublicKeyJwk?: Record<string, unknown> | null;
        readonly kemPublicKeyJwk?: Record<string, unknown> | null;
        /** D-SEC-13: with no ML-DSA key bound, the pinned thumbprint (D-PQC-08's allowance otherwise). */
        readonly pqRebindKid?: string | null;
    } | null;
    readonly nowS: number;
    readonly issuedAt: number;
    /** The Ed25519 signature verifies under the bound brain key. */
    readonly edOk: boolean;
    /** The ML-DSA-44 signature verifies under the bound token key (false when none was sent). */
    readonly pqOk: boolean;
    /** The new key's `pub`. */
    readonly pub: string;
}): KemBindVerdict {
    if (!Number.isSafeInteger(i.issuedAt) || Math.abs(i.nowS - i.issuedAt) > KEM_BIND_SKEW_S) {
        return { kind: 'refuse', status: 401, error: 'stale_registration' };
    }
    if (!i.rec) return { kind: 'refuse', status: 403, error: 'brain_not_registered' };
    if (i.rec.revoked) return { kind: 'refuse', status: 403, error: 'brain_revoked' };
    if (!i.edOk) return { kind: 'refuse', status: 401, error: 'invalid_signature' };
    const pqBound = i.rec.pqPublicKeyJwk !== undefined && i.rec.pqPublicKeyJwk !== null;
    if (pqBound && !i.pqOk) return { kind: 'refuse', status: 401, error: 'invalid_signature_pq' };
    if (!pqBound && typeof i.rec.pqRebindKid === 'string') return { kind: 'refuse', status: 409, error: 'pq_key_not_bound' };
    const bound = i.rec.kemPublicKeyJwk;
    if (bound !== undefined && bound !== null) {
        return bound['pub'] === i.pub ? { kind: 'same' } : { kind: 'refuse', status: 409, error: 'kem_key_already_bound' };
    }
    return { kind: 'bind' };
}

export type RelayVerdict = { ok: true } | { ok: false; error: 'hybrid_required' | 'invalid_ciphertext' };

/** A whisper envelope: `version` 1 (classical, the default) or 2 (hybrid, `NWv2` shape). */
export function whisperRelayVerdict(i: { readonly version: unknown; readonly blob: Buffer; readonly recipientKemBound: boolean }): RelayVerdict {
    const version = i.version === undefined ? 1 : i.version;
    if (version !== 1 && version !== 2) return { ok: false, error: 'invalid_ciphertext' };
    if (version === 2 && !isWhisperV2(i.blob)) return { ok: false, error: 'invalid_ciphertext' };
    if (i.recipientKemBound && version !== 2) return { ok: false, error: 'hybrid_required' };
    return { ok: true };
}

/** A P2P SDP blob: to a Brain with a bound KEM key, only the `NPv2` shape. */
export function p2pRelayVerdict(i: { readonly blob: Buffer; readonly recipientKemBound: boolean }): RelayVerdict {
    if (i.recipientKemBound && !isP2pV2(i.blob)) return { ok: false, error: 'hybrid_required' };
    return { ok: true };
}
