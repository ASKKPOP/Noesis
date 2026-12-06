/**
 * D-PQC-10 (post-quantum plan P4, the ecosystem watch) — the algorithms the dashboard's sign-in
 * accepts on the ID tokens Google and Apple send (Auth.js, `auth.ts`). The one place they are
 * written in the dashboard; the Grid's own list is grid/src/crypto/ecosystem.ts.
 *
 * A set, never one pinned algorithm and never "whatever the issuer's metadata lists": today's RS256
 * (both providers' OpenID metadata list only RS256) plus the JOSE post-quantum algorithms (ML-DSA,
 * draft-ietf-cose-dilithium) they would move to. `none` and HMAC are never in a set. Property P-ALGSET-04; the CI
 * gate scripts/check-algorithm-sets.mjs checks these sets and that both providers use them.
 *
 * This file imports nothing, so the CI gate can load it before `npm ci`.
 */

export type IdTokenProvider = 'google' | 'apple';

export const ID_TOKEN_ALGS: Readonly<Record<IdTokenProvider, readonly string[]>> = {
    google: ['RS256', 'ML-DSA-44', 'ML-DSA-65', 'ML-DSA-87'],
    apple: ['RS256', 'ML-DSA-44', 'ML-DSA-65', 'ML-DSA-87'],
};

/**
 * The provider's `client` option for Auth.js: oauth4webapi accepts the ID token only when its `alg`
 * is in this list (`checkSigningAlgorithm` takes a list as well as a string). Its `Client` type names
 * the field as one string, so the list goes in through that type's own index signature
 * (`[parameter: string]: JsonValue`) rather than a cast; the property test checks the result in
 * Auth.js and oauth4webapi. Auth.js merges it with the provider's own client settings.
 */
export function idTokenClient(provider: IdTokenProvider): Record<string, string[]> {
    return { id_token_signed_response_alg: [...ID_TOKEN_ALGS[provider]] };
}
