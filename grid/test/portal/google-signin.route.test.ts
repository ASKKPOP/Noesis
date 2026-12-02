/**
 * Google sign-in route (P-GOOGLE-02…04, verification/PROPERTIES.md): one account per verified
 * email, only person DIDs, and a refusal creates nothing and sets no cookie. Google's signature
 * check is replaced by a fake verifier; the judge and the account logic are the real ones.
 * Generated inputs, seed printed (FC_SEED / PBT_SEED; PBT_RUNS).
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import Fastify from 'fastify';
import fastifyCookie from '@fastify/cookie';
import { registerGoogleSignInRoute, type GoogleTokenVerifier } from '../../src/api/portal/google-signin.js';
import { HumanRegistry } from '../../src/human/HumanRegistry.js';
import { AuditChain } from '../../src/audit/chain.js';

const SEED_ENV = process.env.FC_SEED ?? process.env.PBT_SEED;
const SEED = SEED_ENV !== undefined ? Number(SEED_ENV) : Date.now() % 2147483647;
const RUNS = Number(process.env.PBT_RUNS ?? 1000);
console.log(`[google sign-in route] seed=${SEED} runs=${RUNS}`);

const CLIENT = '650947093542-abc.apps.googleusercontent.com';
const NOW = 1_800_000_000;
const GRID = 'genesis';

/** A fake token is "good:<email>" (verified), "unverified:<email>", or anything else (bad signature). */
const fakeVerifier: GoogleTokenVerifier = async (t) => {
    const [kind, email] = t.split(':', 2) as [string, string | undefined];
    if (kind === 'good') return { iss: 'https://accounts.google.com', aud: CLIENT, exp: NOW + 600, email_verified: true, email };
    if (kind === 'unverified') return { iss: 'https://accounts.google.com', aud: CLIENT, exp: NOW + 600, email_verified: false, email };
    throw new Error('bad signature');
};

async function build(opts: { clientIds?: string[] } = {}) {
    const app = Fastify();
    await app.register(fastifyCookie);
    const humanRegistry = new HumanRegistry();
    const audit = new AuditChain();
    const services = { gridName: GRID, humanRegistry, audit, clock: { state: { tick: 7 } }, humanPool: undefined } as never;
    registerGoogleSignInRoute(app, services, { verifier: fakeVerifier, clientIds: opts.clientIds ?? [CLIENT], nowSec: () => NOW });
    await app.ready();
    const signIn = (id_token: unknown) => app.inject({ method: 'POST', url: '/portal/auth/oauth/google', payload: { id_token } });
    return { app, humanRegistry, audit, signIn };
}

const methodsOf = (audit: AuditChain) => audit.all().map((e) => `${e.eventType}:${(e.payload as { method?: string; identity_method?: string }).method ?? (e.payload as { identity_method?: string }).identity_method}`);

describe('Google sign-in route', () => {
    it('a new verified email gets a person account, a session cookie and the three audit events', async () => {
        const { app, signIn, audit } = await build();
        const res = await signIn('good:alice@example.com');
        expect(res.statusCode).toBe(201);
        const body = JSON.parse(res.body);
        expect(body.did).toMatch(/^did:noesis:human:email:[0-9a-f-]{36}$/);
        expect(body.is_new).toBe(true);
        expect(String(res.headers['set-cookie'])).toContain('noesis_portal_token=');
        expect(methodsOf(audit)).toEqual(['human.identified:google', 'portal.auth.register:google', 'portal.auth.login:google']);
        await app.close();
    });

    it('signing in again gives the same DID and only a login event', async () => {
        const { app, signIn, audit } = await build();
        const first = JSON.parse((await signIn('good:alice@example.com')).body);
        const again = await signIn('good:alice@example.com');
        expect(again.statusCode).toBe(200);
        expect(JSON.parse(again.body)).toMatchObject({ did: first.did, is_new: false });
        expect(methodsOf(audit).slice(3)).toEqual(['portal.auth.login:google']);
        await app.close();
    });

    it('links existing account case-insensitively', async () => {
        const { app, signIn, humanRegistry } = await build();
        const existing = humanRegistry.createHuman({ email: 'info@askkpop.com', password_hash: 'x:y', grid_name: GRID });
        const res = await signIn('good:Info@AskKpop.com');
        expect(res.statusCode).toBe(200);
        expect(JSON.parse(res.body).did).toBe(existing.did);
        expect(humanRegistry.listByGrid(GRID)).toHaveLength(1);
        await app.close();
    });

    it('bad signature creates nothing and sets no cookie', async () => {
        const { app, signIn, humanRegistry, audit } = await build();
        for (const t of ['bad-signature', 'unverified:alice@example.com', '', 42, undefined]) {
            const res = await signIn(t);
            expect(res.statusCode).toBe(401);
            expect(JSON.parse(res.body)).toEqual({ error: 'invalid_google_token' });
            expect(res.headers['set-cookie']).toBeUndefined();
        }
        expect(humanRegistry.listByGrid(GRID)).toHaveLength(0);
        expect(audit.length).toBe(0);
        await app.close();
    });

    it('a Grid with no Google client ID answers 503 and creates nothing', async () => {
        const { app, signIn, humanRegistry } = await build({ clientIds: [] });
        const res = await signIn('good:alice@example.com');
        expect(res.statusCode).toBe(503);
        expect(JSON.parse(res.body).error).toBe('google_signin_unconfigured');
        expect(humanRegistry.listByGrid(GRID)).toHaveLength(0);
        await app.close();
    });

    it('P-GOOGLE-02 P-GOOGLE-03 P-GOOGLE-04 stateful: any sequence of sign-ins → one person DID per verified email, refusals change nothing', async () => {
        const pool = ['a@x.io', 'B@x.io', 'b@x.io', 'c@y.org'];
        const step = fc.oneof(
            fc.constantFrom(...pool).map((e) => `good:${e}`),
            fc.constantFrom(...pool).map((e) => `unverified:${e}`),
            fc.constant('garbage'),
        );
        await fc.assert(fc.asyncProperty(fc.array(step, { maxLength: 12 }), async (steps) => {
            const { app, signIn, humanRegistry } = await build();
            const didOf = new Map<string, string>();
            for (const t of steps) {
                const before = humanRegistry.listByGrid(GRID).length;
                const res = await signIn(t);
                if (t.startsWith('good:')) {
                    const email = t.slice(5).toLowerCase();
                    const did = JSON.parse(res.body).did as string;
                    expect(did).toMatch(/^did:noesis:human:/);
                    if (didOf.has(email)) expect(did).toBe(didOf.get(email));
                    didOf.set(email, did);
                } else {
                    expect(res.statusCode).toBe(401);
                    expect(res.headers['set-cookie']).toBeUndefined();
                    expect(humanRegistry.listByGrid(GRID).length).toBe(before);
                }
            }
            expect(humanRegistry.listByGrid(GRID).length).toBe(didOf.size);
            expect(new Set(didOf.values()).size).toBe(didOf.size);
            await app.close();
        }), { seed: SEED, numRuns: RUNS });
    }, 60_000); // a stateful run of many sign-ins; at the 5 s default it timed out on a slow CI runner (2026-12-02)
});

describe('P-GOOGLE-05: Google drops a password set without proof of the email (SECURITY 2026-12-01)', () => {
    it('whoever signed up first with the email, after Google proves it the old password no longer opens the account', async () => {
        await fc.assert(fc.asyncProperty(fc.emailAddress(), fc.boolean(), fc.boolean(), async (email, preexisting, withPassword) => {
            const { app, signIn, humanRegistry } = await build();
            const pre = preexisting ? humanRegistry.createHuman({ email, ...(withPassword ? { password_hash: 'salt:hash' } : {}), grid_name: GRID }) : undefined;
            const res = await signIn(`good:${email}`);
            expect([200, 201]).toContain(res.statusCode);
            if (pre) expect(JSON.parse(res.body).did).toBe(pre.did);
            expect(humanRegistry.getPasswordHash(GRID, email)).toBeUndefined();
            await app.close();
        }), { seed: SEED, numRuns: RUNS });
    });

    it('a refused token leaves the password as it was', async () => {
        const { app, signIn, humanRegistry } = await build();
        humanRegistry.createHuman({ email: 'a@b.co', password_hash: 'salt:hash', grid_name: GRID });
        expect((await signIn('unverified:a@b.co')).statusCode).toBe(401);
        expect(humanRegistry.getPasswordHash(GRID, 'a@b.co')).toBe('salt:hash');
        await app.close();
    });
});
