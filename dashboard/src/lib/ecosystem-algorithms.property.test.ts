// @vitest-environment node
/**
 * D-PQC-10 — P-ALGSET-04 on the real code: the dashboard's Auth.js sign-in accepts a Google or Apple
 * ID token only with an `alg` of that provider's set (dashboard/src/lib/ecosystem-algorithms.ts),
 * never because the provider's published metadata lists it. Runs oauth4webapi's own
 * `processAuthorizationCodeResponse` (what Auth.js calls) with the client Auth.js builds from our
 * provider options (`parseProviders`, the real merge with the provider's defaults).
 * Models: verification/tla/AlgorithmSets.tla, verification/lean/Verification/AlgorithmSets.lean.
 *
 * FC_SEED repeats a run (printed either way); FC_RUNS sets the cases per property (default 1000).
 */
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as oauth from 'oauth4webapi';
import Google from 'next-auth/providers/google';
import Apple from 'next-auth/providers/apple';
import { ID_TOKEN_ALGS, idTokenClient, type IdTokenProvider } from './ecosystem-algorithms';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = Number(process.env.FC_RUNS ?? 1000);
console.log(`[dashboard algorithm-sets properties] seed=${SEED} runs=${RUNS}`);

/** The rule, written apart from the code. */
const ORACLE: Record<IdTokenProvider, string[]> = {
    google: ['RS256', 'ML-DSA-44', 'ML-DSA-65', 'ML-DSA-87'],
    apple: ['RS256', 'ML-DSA-44', 'ML-DSA-65', 'ML-DSA-87'],
};
const ISSUER: Record<IdTokenProvider, string> = { google: 'https://accounts.google.com', apple: 'https://appleid.apple.com' };
const NAMES = ['RS256', 'RS384', 'PS256', 'ES256', 'ES384', 'EdDSA', 'Ed25519', 'ML-DSA-44', 'ML-DSA-65', 'ML-DSA-87',
    'none', 'HS256', 'HS512', 'rs256', 'None', 'X-NEW', ''];
const anyAlg = fc.oneof({ weight: 6, arbitrary: fc.constantFrom(...NAMES) }, { weight: 1, arbitrary: fc.string({ maxLength: 10 }) });
const provider = fc.constantFrom<IdTokenProvider>('google', 'apple');

/** The provider as Auth.js resolves it: its defaults deep-merged with our options. */
async function resolvedClient(p: IdTokenProvider): Promise<Record<string, unknown>> {
    const require = createRequire(import.meta.url);
    const core = dirname(require.resolve('@auth/core'));
    const { default: parseProviders } = await import(pathToFileURL(join(core, 'lib/utils/providers.js')).href);
    const make = p === 'google' ? Google : Apple;
    const { providers } = parseProviders({
        url: new URL('https://noesiis.com/api/auth'),
        config: { basePath: '/api/auth', providers: [make({ clientId: 'cid', clientSecret: 'sec', client: idTokenClient(p) })] },
    });
    return { client_id: 'cid', ...(providers[0].client as Record<string, unknown>) };
}

const b64 = (o: unknown): string => Buffer.from(JSON.stringify(o)).toString('base64url');
function idToken(alg: string, p: IdTokenProvider): string {
    const now = Math.floor(Date.now() / 1000);
    return `${b64({ alg, typ: 'JWT' })}.${b64({ iss: ISSUER[p], aud: 'cid', sub: 's', iat: now, exp: now + 600 })}.c2ln`;
}

describe('P-ALGSET-04: the dashboard accepts a Google/Apple ID token only with an alg of its set', () => {
    it('the sets are well formed and both providers resolve to them in Auth.js (Apple keeps its own client settings)', async () => {
        for (const p of ['google', 'apple'] as const) {
            expect([...ID_TOKEN_ALGS[p]]).toEqual(ORACLE[p]);
            const c = await resolvedClient(p);
            expect(c['id_token_signed_response_alg']).toEqual(ORACLE[p]);
            if (p === 'apple') expect(c['token_endpoint_auth_method']).toBe('client_secret_post');
        }
    });

    it('oauth4webapi accepts exactly the set’s algs, whatever the issuer’s metadata lists', async () => {
        const clients = { google: await resolvedClient('google'), apple: await resolvedClient('apple') };
        const seen = { accepted: 0, refused: 0, listedButRefused: 0 };
        await fc.assert(fc.asyncProperty(provider, anyAlg, fc.uniqueArray(fc.constantFrom(...NAMES), { maxLength: 5 }), async (p, alg, metadata) => {
            const as = { issuer: ISSUER[p], token_endpoint: `${ISSUER[p]}/token`, id_token_signing_alg_values_supported: metadata } as oauth.AuthorizationServer;
            const response = new Response(JSON.stringify({ access_token: 'a', token_type: 'bearer', id_token: idToken(alg, p) }),
                { status: 200, headers: { 'content-type': 'application/json' } });
            const ok = await oauth.processAuthorizationCodeResponse(as, clients[p] as unknown as oauth.Client, response, { requireIdToken: true })
                .then(() => true, () => false);
            expect(ok).toBe(ORACLE[p].includes(alg));
            seen[ok ? 'accepted' : 'refused']++;
            if (!ok && metadata.includes(alg)) seen.listedButRefused++;
        }), { seed: SEED, numRuns: RUNS });
        expect(seen.accepted).toBeGreaterThan(RUNS / 20);
        expect(seen.refused).toBeGreaterThan(RUNS / 20);
        expect(seen.listedButRefused).toBeGreaterThan(0); // the metadata alone never widens the set
    });
});
