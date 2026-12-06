/**
 * D-PQC-10 (post-quantum plan P4, the ecosystem watch) — the algorithms the Grid accepts from keys
 * SOMEONE ELSE chooses: Google's ID tokens, Ethereum wallets' message signatures. It is the sibling
 * of crypto/suite.ts (which names the Grid's own suites) and the one place these sets are written.
 *
 * Rule: a verifier accepts a SET of algorithms, never one pinned algorithm and never "whatever the
 * token claims". The set holds today's algorithm and the post-quantum one the ecosystem is expected
 * to move to, so the move needs no code change on the day it ships. `none`, the HMAC algorithms
 * (alg confusion: a public key used as an HMAC secret) and anything unknown are refused before any
 * key is looked up. Properties P-ALGSET-01…03 (verification/PROPERTIES.md); the CI gate
 * scripts/check-algorithm-sets.mjs checks these sets and that every verifier takes its set from here.
 *
 * This file imports nothing, so the CI gate can load it before `npm ci`.
 */

/** Asymmetric JOSE algorithms an ecosystem verifier may know (RFC 7518, RFC 8037, draft-ietf-cose-dilithium). */
export const JOSE_ECOSYSTEM_ALGS = [
    'RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512', 'ES256', 'ES384', 'ES512', 'EdDSA', 'Ed25519',
    'ML-DSA-44', 'ML-DSA-65', 'ML-DSA-87',
] as const;
/** Ethereum message signatures (EIP-191 `personal_sign`, secp256k1): the 65-byte r‖s‖v form and the
 *  64-byte EIP-2098 compact form. Both recover the signer's address with ethers `verifyMessage`. */
export const ETHEREUM_SCHEMES = ['eip191-secp256k1', 'eip191-secp256k1-eip2098'] as const;
/** Never accepted by any ecosystem verifier, whatever a set says. */
export const FORBIDDEN_ALGS = ['none', 'HS256', 'HS384', 'HS512'] as const;

export type EcosystemRole = 'google-id-token' | 'ethereum-message';
export const ECOSYSTEM_ROLES: readonly EcosystemRole[] = ['google-id-token', 'ethereum-message'];
/** The roles whose tokens are JOSE (JWS) tokens, verified by `verifyEcosystemJwt` in crypto/suite.ts. */
export type JoseEcosystemRole = 'google-id-token';

/** What each role's set may be drawn from. */
export const ECOSYSTEM_FAMILY: Readonly<Record<EcosystemRole, readonly string[]>> = {
    'google-id-token': JOSE_ECOSYSTEM_ALGS,
    'ethereum-message': ETHEREUM_SCHEMES,
};

/**
 * The sets. google-id-token: RS256 is what Google signs with today (its OpenID metadata lists only
 * RS256); ML-DSA-44/65/87 are the JOSE post-quantum algorithms (draft-ietf-cose-dilithium) Google would publish keys
 * for. A token verifies only under a key in Google's own JWKS whose type matches its `alg`, so
 * listing an algorithm Google does not use yet accepts nothing until Google publishes such a key.
 * ethereum-message: secp256k1 in its two encodings; Ethereum has no post-quantum signature yet, and
 * one arrives as a new member here when the EVM offers one (see contracts/src/NousAccount.sol).
 */
export const ECOSYSTEM_ALGS: Readonly<Record<EcosystemRole, readonly string[]>> = {
    'google-id-token': ['RS256', 'ML-DSA-44', 'ML-DSA-65', 'ML-DSA-87'],
    'ethereum-message': ['eip191-secp256k1', 'eip191-secp256k1-eip2098'],
};

export class EcosystemSetError extends Error {
    constructor(message: string) { super(message); this.name = 'EcosystemSetError'; }
}

/** P-ALGSET-02: a well-formed set for `role` — at least two members (never one pinned algorithm),
 *  no repeats, each one the role's family knows, none forbidden. Throws EcosystemSetError otherwise. */
export function checkEcosystemSet(role: EcosystemRole, set: readonly unknown[]): readonly string[] {
    const family = ECOSYSTEM_FAMILY[role];
    if (!family) throw new EcosystemSetError(`unknown ecosystem role "${String(role)}"`);
    if (set.length < 2) throw new EcosystemSetError(`role ${role}: a set needs at least two algorithms, never one`);
    for (const a of set) {
        if (typeof a !== 'string') throw new EcosystemSetError(`role ${role}: an algorithm is not a string`);
        if ((FORBIDDEN_ALGS as readonly string[]).includes(a)) throw new EcosystemSetError(`role ${role}: "${a}" is never accepted`);
        if (!family.includes(a)) throw new EcosystemSetError(`role ${role}: unknown algorithm "${a}"`);
    }
    if (new Set(set).size !== set.length) throw new EcosystemSetError(`role ${role}: an algorithm named twice`);
    return set as readonly string[];
}

/** Every role's set, checked; the Grid stops at start (module load) when one is malformed. */
export function checkEcosystemSets(sets: Readonly<Record<EcosystemRole, readonly unknown[]>> = ECOSYSTEM_ALGS): void {
    for (const role of ECOSYSTEM_ROLES) checkEcosystemSet(role, sets[role] ?? []);
}
checkEcosystemSets();

/** P-ALGSET-01, the decision (pure): may a token or signature of algorithm `alg` be checked for
 *  `role`? Only when `alg` is a string in the role's set and not forbidden. Nothing the token
 *  carries can widen the set. */
export function ecosystemAccepts(role: EcosystemRole, alg: unknown): boolean {
    if (typeof alg !== 'string') return false;
    if ((FORBIDDEN_ALGS as readonly string[]).includes(alg)) return false;
    return (ECOSYSTEM_ALGS[role] ?? []).includes(alg);
}

/** The set a role's verifier hands its library (a fresh copy, so no caller can change the set). */
export function ecosystemAlgs(role: EcosystemRole): string[] {
    return [...ECOSYSTEM_ALGS[role]];
}

/** The scheme of an Ethereum message signature by its form: `0x` (or `0X`) + hex, 65 bytes → r‖s‖v,
 *  64 bytes → EIP-2098 compact. Anything else (other lengths, no prefix, odd or non-hex digits, not a
 *  string) is null: these are exactly the strings ethers `verifyMessage` would try (its `getBytes`
 *  reads the prefix case-insensitively; the property test found that, regression kept). */
export function ethereumSchemeOf(signature: unknown): (typeof ETHEREUM_SCHEMES)[number] | null {
    if (typeof signature !== 'string' || !/^0[xX][0-9a-fA-F]*$/.test(signature)) return null;
    const hex = signature.length - 2;
    if (hex === 130) return 'eip191-secp256k1';
    if (hex === 128) return 'eip191-secp256k1-eip2098';
    return null;
}
