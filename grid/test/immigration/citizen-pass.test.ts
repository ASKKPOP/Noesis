/**
 * D-V3-48 (E found it): a citizen PERSON gets a citizen pass cookie at /admit, so nginx's
 * auth_request → pass/check (which cannot see the Portal cookie on api.) lets them see the inside
 * file. The pass is good only while they stay a citizen in force here.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { makeHarness, sessionCookie, COOKIE_NAME, type Harness } from './helpers.js';
import { GATE_STANDING_TTL_MS } from '../../src/immigration/service.js';

const CITIZEN = 'did:noesis:human:carol';
let h: Harness | undefined;
afterEach(async () => { delete process.env['GRID_PASS_COOKIE_DOMAIN']; await h?.app.close(); h = undefined; });

async function admitCitizen(hh: Harness) {
    hh.standing.set(CITIZEN, { citizenOf: ['Genesis'] });
    const a = await hh.app.inject({ method: 'POST', url: '/api/v1/immigration/admit', payload: { proof: { kind: 'portal_session' } }, cookies: { [COOKIE_NAME]: await sessionCookie(CITIZEN) } });
    const set = String(a.headers['set-cookie'] ?? '');
    return { a, set, pass: /noesis_pass=([^;]+)/.exec(set)?.[1] };
}
const check = (hh: Harness, pass: string) => hh.app.inject({ method: 'GET', url: '/api/v1/immigration/pass/check', headers: { cookie: `noesis_pass=${pass}` } });

describe('citizen pass for a citizen person', () => {
    it('admit → citizen + an httpOnly pass cookie (GRID_PASS_COOKIE_DOMAIN respected) → pass/check 204', async () => {
        process.env['GRID_PASS_COOKIE_DOMAIN'] = 'noesiis.com';
        h = makeHarness({ mode: 'enforce' });
        const { a, set, pass } = await admitCitizen(h);
        expect(a.json()).toEqual({ status: 'citizen', expires_at: expect.any(Number) });
        expect(set).toContain('HttpOnly');
        expect(set).toContain('Domain=noesiis.com');
        expect(pass).toBeDefined();
        expect((await check(h, pass!)).statusCode).toBe(204);
        expect(h.audit.all().filter((e) => e.eventType.startsWith('immigration.pass_')).length).toBe(0);
    });

    it('frozen after issue → pass/check 401 once the 5 s standing window has passed (within the cache window at most)', async () => {
        h = makeHarness({ mode: 'enforce' });
        const { pass } = await admitCitizen(h);
        expect((await check(h, pass!)).statusCode).toBe(204);
        h.standing.set(CITIZEN, { citizenOf: [], frozenIn: ['genesis'] });
        h.advance(GATE_STANDING_TTL_MS + 1);
        expect((await check(h, pass!)).statusCode).toBe(401);
        expect((await h.app.inject({ method: 'GET', url: '/api/v1/grid/regions', headers: { cookie: `noesis_pass=${pass}` } })).statusCode).toBe(401);
    });

    it('revoked after issue (no longer a citizen, not frozen) → the citizen pass ends too', async () => {
        h = makeHarness({ mode: 'enforce' });
        const { pass } = await admitCitizen(h);
        h.standing.set(CITIZEN, { citizenOf: [] });
        h.advance(GATE_STANDING_TTL_MS + 1);
        expect((await check(h, pass!)).statusCode).toBe(401);
    });

    it('a citizen pass is never found by DID (it cannot make a Brain a visitor) and is not a session', async () => {
        h = makeHarness({ mode: 'enforce' });
        const { pass } = await admitCitizen(h);
        expect(await h.immigration.passes.hasLivePass(CITIZEN)).toBe(false);
        expect((await h.app.inject({ method: 'GET', url: '/api/v1/operator/me/quota', headers: { cookie: `noesis_pass=${pass}` } })).statusCode).toBe(401);
    });
});
