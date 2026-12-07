/**
 * P-COURT-08 — through the real server (policy hook, border gate and the handler's own check): the
 * Court's screen answers a live visitor pass or a citizen, and nobody else, in either border mode.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { makeHarness, sessionCookie, COOKIE_NAME, type Harness } from '../immigration/helpers.js';
import type { GridServices } from '../../src/api/server.js';

const URL = '/api/v1/court/open';
const HUMAN = 'did:noesis:human:alice';
const court = { screen: async () => ({ now_tick: 5, cases: [] }) } as unknown as GridServices['court'];

let h: Harness | undefined;
afterEach(async () => { await h?.app.close(); h = undefined; });

describe('P-COURT-08 — who reads the Court screen on the real server', () => {
    for (const mode of ['enforce', 'report'] as const) {
        it(`${mode}: 401 without a pass; 200 with one; 401 again once it expired`, async () => {
            h = makeHarness({ mode, services: { court } });
            const get = (cookie?: string) => h!.app.inject({ method: 'GET', url: URL, headers: cookie ? { cookie } : {} });
            expect((await get()).statusCode).toBe(401);
            expect((await get('noesis_pass=junk')).statusCode).toBe(401);
            expect((await get(`${COOKIE_NAME}=${await sessionCookie(HUMAN)}`)).statusCode).toBe(401); // signed in, not admitted
            h.standing.set(HUMAN, {});
            const a = await h.app.inject({ method: 'POST', url: '/api/v1/immigration/admit', payload: { proof: { kind: 'portal_session' } }, cookies: { [COOKIE_NAME]: await sessionCookie(HUMAN) } });
            expect(a.statusCode).toBe(200);
            const pass = /noesis_pass=([^;]+)/.exec(String(a.headers['set-cookie']))![1];
            const ok = await get(`noesis_pass=${pass}`);
            expect(ok.statusCode).toBe(200);
            expect(ok.json()).toEqual({ now_tick: 5, cases: [], count: 0 });
            h.advance(24 * 60 * 60 * 1000 + 1);
            expect((await get(`noesis_pass=${pass}`)).statusCode).toBe(401);
        });
    }
});
