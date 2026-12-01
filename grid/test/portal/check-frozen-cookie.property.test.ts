/**
 * P-SANCTION-01 (2026-12-01): a frozen or banned person is stopped on every Portal action route, found
 * from their verified Portal session cookie (the hook used to read a session field nothing set, so no
 * freeze or ban ever applied). Anyone not signed in, an invalid cookie, or a read-only route passes to
 * the route's own checks. Generated inputs; FC_SEED printed.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import Fastify from 'fastify';
import fastifyCookie from '@fastify/cookie';
import { SignJWT } from 'jose';
import { registerFrozenCheck } from '../../src/api/portal/check-frozen.js';
import { COOKIE_NAME, keyPairPromise } from '../../src/api/portal/auth.js';
import type { GridServices } from '../../src/api/server.js';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = Number(process.env.FC_RUNS ?? 1000);
console.log(`[check-frozen cookie] seed=${SEED} runs=${RUNS}`);

const ACTIONS = ['/api/v1/portal/civic/apply', '/api/v1/portal/community/posts', '/api/v1/portal/nous/spawn'];
const READS = ['/api/v1/portal/grids', '/api/v1/portal/community/feed'];

async function cookieFor(did: string): Promise<string> {
    const { privateKey } = await keyPairPromise;
    return new SignJWT({ did }).setProtectedHeader({ alg: 'ES256' }).setIssuedAt().setExpirationTime('1h').sign(privateKey);
}

describe('P-SANCTION-01: freezes and bans apply to the signed-in person', () => {
    it('403 exactly when an action route, a valid person cookie, and the person is banned or frozen', async () => {
        let flags: { frozen: number; banned: number } | null = null;
        const app = Fastify();
        await app.register(fastifyCookie);
        registerFrozenCheck(app, { humanSanctionStore: { getFlags: async () => flags } } as unknown as GridServices);
        for (const u of [...ACTIONS, ...READS]) app.post(u, async () => ({ ok: true }));
        await app.ready();
        const good = await cookieFor('did:noesis:human:email:aaaaaaaa-1111-2222-3333-444444444444');
        const nous = await cookieFor('did:noesis:nous:x');
        await fc.assert(fc.asyncProperty(
            fc.constantFrom(...ACTIONS, ...READS), fc.constantFrom('good', 'none', 'garbage', 'nous'),
            fc.option(fc.record({ frozen: fc.constantFrom(0, 1), banned: fc.constantFrom(0, 1) }), { nil: null }),
            async (url, who, f) => {
                flags = f;
                const cookies = who === 'good' ? { [COOKIE_NAME]: good } : who === 'nous' ? { [COOKIE_NAME]: nous } : who === 'garbage' ? { [COOKIE_NAME]: 'x.y.z' } : {};
                const res = await app.inject({ method: 'POST', url, cookies });
                const stop = ACTIONS.includes(url) && who === 'good' && f !== null && (f.banned === 1 || f.frozen === 1);
                expect(res.statusCode).toBe(stop ? 403 : 200);
                if (stop) expect(res.json().error).toBe(f!.banned === 1 ? 'human_banned' : 'human_frozen');
            }), { seed: SEED, numRuns: RUNS });
        await app.close();
    });
});
