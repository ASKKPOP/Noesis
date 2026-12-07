/**
 * P-SIGNINCHECK-01…03 (verification/PROPERTIES.md): scripts/smoke/ecosystem-signin.mjs passes a host only
 * when every forged sign-in proof got the verifier's own refusal with no session cookie, and the
 * dashboard lists google and apple. An acceptance fails the run; an answer that is not the verifier's
 * refusal (503, 429, no answer, another shape) never counts as a pass.
 *
 * Two halves: generated observations against the script's judges and the whole run (a fake host whose
 * every answer is drawn), then the script run against the real Grid routes (Google sign-in with the real
 * P4 verifier over a local key set, the pre-P4 verifier, an accept-anything verifier; SIWE; account link).
 * Generated inputs, seed printed (FC_SEED / PBT_SEED; PBT_RUNS).
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import Fastify, { type FastifyInstance } from 'fastify';
import fastifyCookie from '@fastify/cookie';
import { createLocalJWKSet, decodeJwt, decodeProtectedHeader, exportJWK, generateKeyPair, jwtVerify, SignJWT } from 'jose';
import { createPublicKey, createVerify, verify as nodeVerify } from 'node:crypto';
import { SiweMessage } from 'siwe';
import {
    REFUSAL, GOOGLE_ROUTE, SIWE_ROUTE, SIWE_NONCE_ROUTE, LINK_ROUTE, PROVIDERS_ROUTE, MALFORMED_ETH_SIGNATURE,
    judgeRefusal, judgeProviders, verdict, isSessionCookie, forgeGoogleTokens, forgeryKeys, siweMessageFor, runChecks, parseArgs,
} from '../../../scripts/smoke/ecosystem-signin.mjs';
import { registerGoogleSignInRoute, googleTokenVerifier, type GoogleTokenVerifier } from '../../src/api/portal/google-signin.js';
import { registerPortalAuthRoutes } from '../../src/api/portal/auth.js';
import { registerAccountLinkRoute } from '../../src/api/routes/account-link.js';
import { requirePortalSession } from '../../src/api/preHandlers/requireDid.js';
import { HumanRegistry } from '../../src/human/HumanRegistry.js';
import { AuditChain } from '../../src/audit/chain.js';

const SEED_ENV = process.env.FC_SEED ?? process.env.PBT_SEED;
const SEED = SEED_ENV !== undefined ? Number(SEED_ENV) : Date.now() % 2147483647;
const RUNS = Number(process.env.PBT_RUNS ?? 1000);
console.log(`[ecosystem-signin] seed=${SEED} runs=${RUNS}`);

const KEYS = forgeryKeys();
const NOW = Math.floor(Date.now() / 1000);
const BASE = 'https://noesis.test';
const API = 'https://api.noesis.test';
type Obs = { status: number | null; error: string | null; cookies: string[] };
type Outcome = 'pass' | 'fail' | 'inconclusive';

// ── The rule, written apart from the code ─────────────────────────────────────────────────────
const SESSION_NAMES = ['noesis_portal_token', 'authjs.session-token', 'session', 'my_token'];
const OTHER_NAMES = ['AWSALB', 'AWSALBCORS', 'theme', 'lang'];
const accepted = (o: Obs) => (o.status !== null && o.status >= 200 && o.status < 300) || o.cookies.some((c) => SESSION_NAMES.includes(c) || /session|token|auth/i.test(c));
function oracle(o: Obs, want: { status: number; error: string }): Outcome {
    if (accepted(o)) return 'fail';
    return o.status === want.status && o.error === want.error ? 'pass' : 'inconclusive';
}

const expectArb = fc.constantFrom(REFUSAL.google, REFUSAL.siwe, REFUSAL.link);
const statusArb = fc.oneof(fc.constant(null), fc.constantFrom(200, 201, 204, 302, 400, 401, 403, 404, 409, 429, 500, 502, 503), fc.integer({ min: 100, max: 599 }));
const errorArb = fc.oneof(fc.constant(null), fc.constantFrom('invalid_google_token', 'invalid_signature', 'portal_session_required', 'google_signin_unconfigured', 'rate_limit_exceeded', 'nonce_unknown'), fc.string());
const cookiesArb = fc.array(fc.oneof(fc.constantFrom(...SESSION_NAMES, ...OTHER_NAMES), fc.string({ minLength: 1, maxLength: 12 })), { maxLength: 3 });
const obsArb: fc.Arbitrary<Obs> = fc.record({ status: statusArb, error: errorArb, cookies: cookiesArb });
const outcomeArb = fc.constantFrom<Outcome>('pass', 'fail', 'inconclusive');

describe('P-SIGNINCHECK-01 + P-SIGNINCHECK-02 judgeRefusal', () => {
    it('pass only for the exact refusal with no session cookie; any acceptance fails; anything else is inconclusive', () => {
        fc.assert(fc.property(obsArb, expectArb, (o, want) => {
            expect(judgeRefusal(o, want).outcome).toBe(oracle(o, want));
        }), { seed: SEED, numRuns: RUNS });
    });

    it('a 2xx answer or a session cookie is a fail whatever the body says', () => {
        fc.assert(fc.property(fc.integer({ min: 200, max: 299 }), errorArb, cookiesArb, expectArb, (status, error, cookies, want) => {
            expect(judgeRefusal({ status, error, cookies }, want).outcome).toBe('fail');
            expect(judgeRefusal({ status: want.status, error: want.error, cookies: [...cookies, 'noesis_portal_token'] }, want).outcome).toBe('fail');
        }), { seed: SEED, numRuns: RUNS });
    });

    it('a non-refusal answer (503 unconfigured, 429, no answer, another error) is never a pass', () => {
        const notRefusal = fc.tuple(obsArb, expectArb).filter(([o, want]) => !(o.status === want.status && o.error === want.error));
        fc.assert(fc.property(notRefusal, ([o, want]) => {
            expect(judgeRefusal(o, want).outcome).not.toBe('pass');
        }), { seed: SEED, numRuns: RUNS });
    });

    it('session cookie names: the Portal cookie and anything named like a session; not load-balancer cookies', () => {
        for (const n of SESSION_NAMES) expect(isSessionCookie(n)).toBe(true);
        for (const n of OTHER_NAMES) expect(isSessionCookie(n)).toBe(false);
    });
});

describe('P-SIGNINCHECK-03 judgeProviders', () => {
    it('pass only for HTTP 200 naming both google and apple; a 200 missing one fails', () => {
        const entry = (id: string) => fc.oneof(fc.constant({ id }), fc.constant({ id: 'other' }), fc.constant(undefined), fc.anything());
        const provArb = fc.oneof(fc.constant(null), fc.record({ google: entry('google'), apple: entry('apple') }, { requiredKeys: [] }), fc.anything());
        fc.assert(fc.property(fc.constantFrom(200, 404, 500, null), provArb, (status, providers) => {
            const p = providers as Record<string, { id?: unknown } | undefined> | null;
            const listed = p !== null && typeof p === 'object';
            const both = listed && (p as Record<string, { id?: unknown }>)['google']?.id === 'google' && (p as Record<string, { id?: unknown }>)['apple']?.id === 'apple';
            const want: Outcome = status !== 200 || !listed ? 'inconclusive' : both ? 'pass' : 'fail';
            expect(judgeProviders({ status, providers }).outcome).toBe(want);
        }), { seed: SEED, numRuns: RUNS });
    });
});

describe('P-SIGNINCHECK-01 + P-SIGNINCHECK-02 verdict', () => {
    it('0 only when every check passed (and there was one); 1 when any failed; else 2', () => {
        fc.assert(fc.property(fc.array(outcomeArb, { maxLength: 14 }), (outs) => {
            const want = outs.includes('fail') ? 1 : outs.length > 0 && outs.every((o) => o === 'pass') ? 0 : 2;
            expect(verdict(outs.map((outcome) => ({ outcome })))).toBe(want);
        }), { seed: SEED, numRuns: RUNS });
    });
});

// ── The whole run against a host whose every answer is drawn ─────────────────────────────────
type Answer = 'refuse' | 'accept-200' | 'accept-cookie' | 'unconfigured-503' | 'rate-429' | 'no-answer' | 'other-error';
const answerArb = fc.constantFrom<Answer>('refuse', 'accept-200', 'accept-cookie', 'unconfigured-503', 'rate-429', 'no-answer', 'other-error');
const CHECKS = 11; // 8 Google tokens, SIWE, account link, providers

function respond(a: Answer, refusal: { status: number; error: string }): Response {
    switch (a) {
        case 'refuse': return Response.json({ error: refusal.error }, { status: refusal.status });
        case 'accept-200': return Response.json({ did: 'did:noesis:human:email:x' }, { status: 200 });
        case 'accept-cookie': return new Response(JSON.stringify({ error: refusal.error }), { status: refusal.status, headers: [['set-cookie', 'noesis_portal_token=abc; Path=/']] });
        case 'unconfigured-503': return Response.json({ error: 'google_signin_unconfigured' }, { status: 503 });
        case 'rate-429': return Response.json({ error: 'rate_limit_exceeded' }, { status: 429 });
        case 'other-error': return Response.json({ error: 'nonce_unknown' }, { status: 401 });
        case 'no-answer': throw new TypeError('fetch failed');
    }
}

function fakeHost(answers: Answer[], providers: unknown) {
    let google = 0;
    const seen: string[] = [];
    const fetchImpl = (async (input: string, init?: RequestInit) => {
        const url = new URL(input);
        seen.push(`${init?.method ?? 'GET'} ${url.host}${url.pathname}`);
        if (url.pathname === GOOGLE_ROUTE) return respond(answers[google++]!, REFUSAL.google);
        if (url.pathname === SIWE_NONCE_ROUTE) return Response.json({ nonce: 'abcdef1234567890' });
        if (url.pathname === SIWE_ROUTE) return respond(answers[8]!, REFUSAL.siwe);
        if (url.pathname === LINK_ROUTE) return respond(answers[9]!, REFUSAL.link);
        if (url.pathname === PROVIDERS_ROUTE) return Response.json(providers);
        return new Response('not found', { status: 404 });
    }) as unknown as typeof fetch;
    return { fetchImpl, seen };
}

describe('P-SIGNINCHECK-01 + P-SIGNINCHECK-02 the whole run', () => {
    it('exit 0 only when every route refused and both providers are listed; 1 on any acceptance; else 2', async () => {
        await fc.assert(fc.asyncProperty(
            fc.array(answerArb, { minLength: 10, maxLength: 10 }),
            fc.constantFrom({ google: { id: 'google' }, apple: { id: 'apple' } }, { google: { id: 'google' } }, {}),
            async (answers, providers) => {
                const { fetchImpl, seen } = fakeHost(answers, providers);
                const results = await runChecks({ base: BASE, api: API, fetchImpl, keys: KEYS, nowSec: NOW, pauseMs: 0 });
                expect(results).toHaveLength(CHECKS);
                const bothListed = 'apple' in providers;
                const anyAccept = answers.some((a) => a.startsWith('accept')) || !bothListed;
                const allRefused = answers.every((a) => a === 'refuse') && bothListed;
                expect(verdict(results)).toBe(anyAccept ? 1 : allRefused ? 0 : 2);
                // Forged proofs go to the Grid host, the provider list to the dashboard host.
                expect(seen.filter((s) => s.includes(GOOGLE_ROUTE)).every((s) => s.startsWith('POST api.noesis.test'))).toBe(true);
                expect(seen).toContain(`GET noesis.test${PROVIDERS_ROUTE}`);
            },
        ), { seed: SEED, numRuns: RUNS });
    }, 120_000);
});

// ── The forged tokens are what they say ──────────────────────────────────────────────────────
describe('forged tokens', () => {
    it('each token names the algorithm it claims, carries the given kid, and none is valid under the key it names', async () => {
        const g = await generateKeyPair('RS256', { extractable: true });
        const pem = createPublicKey({ key: (await exportJWK(g.publicKey)) as never, format: 'jwk' }).export({ type: 'spki', format: 'pem' }) as string;
        const tokens = forgeGoogleTokens(NOW, { kid: 'g-1', pem }, KEYS);
        const byId = Object.fromEntries(tokens.map((t: { id: string; token: string }) => [t.id, t.token]));
        const algs = Object.fromEntries(tokens.map((t: { id: string; token: string }) => [t.id, decodeProtectedHeader(t.token).alg]));
        expect(algs).toEqual({
            'alg-none': 'none', 'alg-hs256-pubkey': 'HS256', 'alg-unknown': 'XS999', 'ps256-foreign': 'PS256',
            'es256-foreign': 'ES256', 'rs256-foreign': 'RS256', 'mldsa44-no-key': 'ML-DSA-44', 'rs256-expired': 'RS256',
        });
        expect(byId['alg-none']!.endsWith('.')).toBe(true);
        for (const t of tokens.filter((x: { id: string }) => x.id !== 'alg-none')) expect(decodeProtectedHeader(t.token).kid).toBe('g-1');
        expect(decodeJwt(byId['rs256-expired']!).exp).toBeLessThan(NOW);
        for (const id of ['alg-none', 'alg-hs256-pubkey', 'rs256-foreign']) expect(decodeJwt(byId[id]!).exp).toBeGreaterThan(NOW);
        // Signed by the forger's own key: verifies under it, never under "Google's".
        const [h, p, s] = byId['rs256-foreign']!.split('.');
        const pub = createPublicKey(KEYS.rsa);
        expect(createVerify('sha256').update(`${h}.${p}`).verify(pub, Buffer.from(s!, 'base64url'))).toBe(true);
        expect(createVerify('sha256').update(`${h}.${p}`).verify(pem, Buffer.from(s!, 'base64url'))).toBe(false);
        const [eh, ep, es] = byId['es256-foreign']!.split('.');
        expect(nodeVerify('sha256', Buffer.from(`${eh}.${ep}`), { key: createPublicKey(KEYS.ec), dsaEncoding: 'ieee-p1363' }, Buffer.from(es!, 'base64url'))).toBe(true);
        // The HS256 token is keyed with the given public key (the alg-confusion attack).
        await expect(jwtVerify(byId['alg-hs256-pubkey']!, new TextEncoder().encode(pem), { algorithms: ['HS256'] })).resolves.toBeTruthy();
        // And none of them verifies under the real key.
        const jwks = createLocalJWKSet({ keys: [{ ...(await exportJWK(g.publicKey)), kid: 'g-1', alg: 'RS256', use: 'sig' }] });
        for (const t of tokens) await expect(googleTokenVerifier(jwks)(t.token)).rejects.toBeTruthy();
    }, 60_000);

    it('the SIWE message is one the real siwe library accepts, so the refusal is the signature', () => {
        const m = new SiweMessage(siweMessageFor('noesiis.com', 'https://noesiis.com', 'abcdef1234567890'));
        expect(m.domain).toBe('noesiis.com');
        expect(MALFORMED_ETH_SIGNATURE.length).toBe(2 + 132);
    });

    it('arguments: --base required, --api defaults to it, trailing slashes dropped', () => {
        expect(parseArgs(['--base', 'https://a.test/'])).toEqual({ base: 'https://a.test', api: 'https://a.test', googleJwks: true });
        expect(parseArgs(['--base', 'https://a.test', '--api', 'https://api.a.test//', '--no-google-jwks'])).toEqual({ base: 'https://a.test', api: 'https://api.a.test', googleJwks: false });
        expect(() => parseArgs([])).toThrow();
        expect(() => parseArgs(['--base', 'x', '--bogus'])).toThrow();
    });
});

// ── The script against the real Grid routes ──────────────────────────────────────────────────
async function realGrid(verifier: GoogleTokenVerifier, clientIds: string[]) {
    const services = { gridName: 'genesis', humanRegistry: new HumanRegistry(), audit: new AuditChain(), clock: { state: { tick: 1 } }, humanPool: undefined } as never;
    const google = Fastify();
    await google.register(fastifyCookie);
    registerGoogleSignInRoute(google, services, { verifier, clientIds, nowSec: () => NOW });
    const auth = Fastify();
    await auth.register(fastifyCookie);
    // The central policy hook's part for the account link (portal_session_required), as on the server.
    auth.addHook('onRequest', async (req, reply) => {
        if (req.url.split('?')[0] === LINK_ROUTE) {
            const ctx = await requirePortalSession(req, reply);
            if (ctx) req.didContext = ctx;
        }
    });
    registerPortalAuthRoutes(auth, services);
    registerAccountLinkRoute(auth, services);
    await google.ready();
    await auth.ready();
    const inject = async (app: FastifyInstance, url: URL, init?: RequestInit) => {
        const r = await app.inject({ method: (init?.method ?? 'GET') as 'GET', url: url.pathname, headers: init?.headers as Record<string, string>, payload: init?.body as string });
        const setCookie = r.headers['set-cookie'];
        const headers: [string, string][] = [['content-type', String(r.headers['content-type'] ?? 'text/plain')]];
        for (const c of setCookie === undefined ? [] : Array.isArray(setCookie) ? setCookie : [setCookie]) headers.push(['set-cookie', c]);
        return new Response(r.body, { status: r.statusCode, headers });
    };
    const fetchImpl = (async (input: string, init?: RequestInit) => {
        const url = new URL(input);
        if (url.pathname === PROVIDERS_ROUTE) return Response.json({ google: { id: 'google' }, apple: { id: 'apple' } });
        return inject(url.pathname === GOOGLE_ROUTE ? google : auth, url, init);
    }) as unknown as typeof fetch;
    return { fetchImpl, services: services as unknown as { humanRegistry: HumanRegistry; audit: AuditChain }, close: () => Promise.all([google.close(), auth.close()]) };
}

describe('the script against the real Grid routes', () => {
    const FORGED_AUD = 'signin-check.invalid.apps.googleusercontent.com';

    async function localGoogle() {
        const g = await generateKeyPair('RS256', { extractable: true });
        const jwk = { ...(await exportJWK(g.publicKey)), kid: 'local-google-1', alg: 'RS256', use: 'sig' };
        const pem = createPublicKey({ key: jwk as never, format: 'jwk' }).export({ type: 'spki', format: 'pem' }) as string;
        return { g, jwks: createLocalJWKSet({ keys: [jwk] }), googleKey: { kid: jwk.kid, pem } };
    }

    it('the P4 verifier: every forged proof refused, nothing created, exit 0 — and the same Grid accepts an honest token', async () => {
        const { g, jwks, googleKey } = await localGoogle();
        // Our client ID is the forged tokens' audience too, so only the signature stands between them and a session.
        const grid = await realGrid(googleTokenVerifier(jwks), [FORGED_AUD]);
        const results = await runChecks({ base: BASE, api: API, fetchImpl: grid.fetchImpl, googleKey, keys: KEYS, nowSec: NOW, pauseMs: 0 });
        expect(results.map((r: { id: string; outcome: string }) => `${r.id}:${r.outcome}`).filter((s: string) => !s.endsWith(':pass'))).toEqual([]);
        expect(verdict(results)).toBe(0);
        expect(grid.services.humanRegistry.listByGrid('genesis')).toHaveLength(0);
        expect(grid.services.audit.length).toBe(0);
        // Positive control: an honest token for that audience opens a session, so the refusals above are the verifier's.
        const honest = await new SignJWT({ email: 'a@example.com', email_verified: true }).setProtectedHeader({ alg: 'RS256', kid: googleKey.kid })
            .setIssuer('https://accounts.google.com').setAudience(FORGED_AUD).setExpirationTime(NOW + 600).sign(g.privateKey);
        const r = await grid.fetchImpl(`${API}${GOOGLE_ROUTE}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id_token: honest }) });
        expect(r.status).toBe(201);
        await grid.close();
    }, 60_000);

    it('the pre-P4 verifier (jose picks the alg from the key set) gives the same table: P4 is not visible from outside', async () => {
        const { jwks, googleKey } = await localGoogle();
        const preP4: GoogleTokenVerifier = async (t) => (await jwtVerify(t, jwks)).payload as Record<string, unknown>;
        const grid = await realGrid(preP4, [FORGED_AUD]);
        const results = await runChecks({ base: BASE, api: API, fetchImpl: grid.fetchImpl, googleKey, keys: KEYS, nowSec: NOW, pauseMs: 0 });
        expect(verdict(results)).toBe(0);
        await grid.close();
    }, 60_000);

    it('a verifier that checks no signature: the script fails the run (exit 1) and names the accepted tokens', async () => {
        const { googleKey } = await localGoogle();
        const broken: GoogleTokenVerifier = async (t) => decodeJwt(t) as Record<string, unknown>;
        const grid = await realGrid(broken, [FORGED_AUD]);
        const results = await runChecks({ base: BASE, api: API, fetchImpl: grid.fetchImpl, googleKey, keys: KEYS, nowSec: NOW, pauseMs: 0 });
        expect(verdict(results)).toBe(1);
        const failed = results.filter((r: { outcome: string }) => r.outcome === 'fail').map((r: { id: string }) => r.id);
        // Every unexpired forged token gets in; the expired one is still refused by the claims judge.
        expect(failed).toEqual(['google:alg-none', 'google:alg-hs256-pubkey', 'google:alg-unknown', 'google:ps256-foreign', 'google:es256-foreign', 'google:rs256-foreign', 'google:mldsa44-no-key']);
        await grid.close();
    }, 60_000);

    it('Google sign-in not configured: every Google check is inconclusive, never a pass (exit 2)', async () => {
        const { jwks, googleKey } = await localGoogle();
        const grid = await realGrid(googleTokenVerifier(jwks), []);
        const results = await runChecks({ base: BASE, api: API, fetchImpl: grid.fetchImpl, googleKey, keys: KEYS, nowSec: NOW, pauseMs: 0 });
        expect(results.filter((r: { id: string }) => r.id.startsWith('google:')).every((r: { outcome: string }) => r.outcome === 'inconclusive')).toBe(true);
        expect(verdict(results)).toBe(2);
        await grid.close();
    }, 60_000);
});
