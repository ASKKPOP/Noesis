/**
 * D-PQC-07 (post-quantum plan P2, step 4) — the civic oath on ML-DSA-44, and the Brain key code.
 *
 * The sponsor files the Brain's **key code** in the Portal: its Ed25519 public key (JWK `x`, 43
 * characters) and, after a dot, the RFC 7638 thumbprint of its ML-DSA-44 token key (43 more). A
 * 43-character key alone still files, as an approval without a thumbprint (Brains before D-PQC-07).
 *
 * The Civic-DID request keeps its Ed25519 oath (`existence_key_signature`, a compact JWS over the
 * oath text, which Grids before D-PQC-07 check) and adds the **hybrid oath**: both keys sign
 *   JSON.stringify({ purpose: 'noesis-civic-oath-v2', existence_did, civic_oath, pq_public_key_jwk })
 * (`oath_signature`: Ed25519, `oath_signature_pq`: ML-DSA-44, detached, base64url).
 *
 * P-OATHPQ-02, the rule: an approval that names a thumbprint is redeemed only by that ML-DSA key
 * with both hybrid signatures valid — never by the Ed25519 oath alone (no downgrade). Hybrid parts
 * that are sent must verify, whatever the approval says. The key issued with is stored with the
 * Civic-DID, and the Brain's token row is created with it already bound (P-OATHPQ-03), so a Brain
 * filed by key code never signs a bearer token with Ed25519.
 */

/** The Ed25519 key or ML-DSA thumbprint shape: 32 bytes, base64url without padding. */
const PART = '[A-Za-z0-9_-]{43}';
const KEY_ONLY_RE = new RegExp(`^(${PART})$`);
const KEY_CODE_RE = new RegExp(`^(${PART})\\.(${PART})$`);

export interface BrainKeyCode {
    /** The Ed25519 public key, JWK `x`. */
    readonly x: string;
    /** The ML-DSA-44 token key's RFC 7638 thumbprint; null for a key filed alone (before D-PQC-07). */
    readonly pqKid: string | null;
}

/** P-OATHPQ-01: the key code the sponsor filed, or null for anything else. */
export function parseBrainKeyCode(text: unknown): BrainKeyCode | null {
    if (typeof text !== 'string') return null;
    const both = KEY_CODE_RE.exec(text);
    if (both) return { x: both[1]!, pqKid: both[2]! };
    const one = KEY_ONLY_RE.exec(text);
    return one ? { x: one[1]!, pqKid: null } : null;
}

export const OATH_V2_PURPOSE = 'noesis-civic-oath-v2';

/** The text both hybrid oath signatures cover (the Brain builds the same bytes). */
export function oathV2Message(existenceDid: string, civicOath: string, pqPublicKeyJwk: { kty: unknown; alg: unknown; pub: unknown }): Buffer {
    return Buffer.from(JSON.stringify({
        purpose: OATH_V2_PURPOSE,
        existence_did: existenceDid,
        civic_oath: civicOath,
        pq_public_key_jwk: { kty: pqPublicKeyJwk.kty, alg: pqPublicKeyJwk.alg, pub: pqPublicKeyJwk.pub },
    }), 'utf8');
}

export type OathVerdict =
    | { readonly kind: 'issue'; readonly pq: boolean }
    | { readonly kind: 'refuse'; readonly status: number; readonly error: string };

/**
 * P-OATHPQ-02, the decision itself (pure). Called after the Ed25519 oath verified and the Nous was
 * found unregistered. `approval`: undefined = none approved, `x` null = an approval filed without
 * a Brain key (the older civic route), `pqKid` null = filed with a key alone. `hybrid`: null when
 * the request carries no hybrid oath; else the thumbprint of its ML-DSA key and the two checks.
 * `gated`: false only where there is no database (the crypto-only test contexts), which have no
 * approvals.
 */
export function decideCivicOath(i: {
    readonly gated: boolean;
    readonly approval: { readonly x: string | null; readonly pqKid: string | null } | undefined;
    readonly x: string | null;
    readonly hybrid: { readonly pqKid: string; readonly edOk: boolean; readonly pqOk: boolean } | null;
}): OathVerdict {
    if (i.gated) {
        if (i.approval === undefined) return { kind: 'refuse', status: 403, error: 'portal_approval_required' };
        if (i.approval.x !== null && i.x !== i.approval.x) return { kind: 'refuse', status: 403, error: 'brain_key_not_enrolled' };
    }
    if (i.hybrid !== null) {
        if (!i.hybrid.edOk) return { kind: 'refuse', status: 401, error: 'invalid_oath_signature' };
        if (!i.hybrid.pqOk) return { kind: 'refuse', status: 401, error: 'invalid_oath_signature_pq' };
    }
    const filed = i.gated ? i.approval?.pqKid ?? null : null;
    if (filed !== null) {
        if (i.hybrid === null) return { kind: 'refuse', status: 403, error: 'brain_pq_key_required' };
        if (i.hybrid.pqKid !== filed) return { kind: 'refuse', status: 403, error: 'brain_pq_key_not_enrolled' };
    }
    return { kind: 'issue', pq: i.hybrid !== null };
}
