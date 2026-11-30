/**
 * D-V3-48 Task B3 — the inside gate on a real server: report vs enforce, who may enter, the
 * exempt, expiry mid-visit, and what a visitor still may not do.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { SignJWT, generateKeyPair, exportJWK } from 'jose';
import { makeHarness, sessionCookie, COOKIE_NAME, type Harness } from './helpers.js';
import { keyPairPromise } from '../../src/api/portal/auth.js';
import { DEFAULT_PASS_TTL_MS } from '../../src/immigration/pass.js';
import { gateDecision, runInsideGate } from '../../src/api/preHandlers/insideGate.js';
import { civicDutyDenies } from '../../src/api/civic-duty-gate.js';
import { ROUTE_DID_POLICY } from '../../src/api/policy.js';
import { lookupClass } from '../../src/api/route-class.js';

const HUMAN = 'did:noesis:human:alice';
const INSIDE = '/api/v1/grid/regions';
const OUTSIDE = ['/health', '/api/v1/grid/status', '/api/v1/grid/clock', '/api/v1/grid/profile', '/api/v1/scene/events', '/api/v1/immigration/info'];

let h: Harness | undefined;
afterEach(async () => { await h?.app.close(); h = undefined; });

async function passCookie(hh: Harness, did = HUMAN): Promise<string> {
    hh.standing.set(did, {});
    const a = await hh.app.inject({ method: 'POST', url: '/api/v1/immigration/admit', payload: { proof: { kind: 'portal_session' } }, cookies: { [COOKIE_NAME]: await sessionCookie(did) } });
    expect(a.statusCode).toBe(200);
    return /noesis_pass=([^;]+)/.exec(String(a.headers['set-cookie']))![1];
}

async function civicBearer(sub: string): Promise<string> {
    const { privateKey } = await keyPairPromise;
    return new SignJWT({}).setProtectedHeader({ alg: 'ES256' }).setSubject(sub).setIssuedAt().setExpirationTime('1h').sign(privateKey);
}

describe('inside gate — enforce', () => {
    it('anonymous: outside 200, inside 401 immigration_required with the border address', async () => {
        h = makeHarness({ mode: 'enforce' });
        for (const url of OUTSIDE) expect([url, (await h.app.inject({ method: 'GET', url })).statusCode]).toEqual([url, 200]);
        const r = await h.app.inject({ method: 'GET', url: INSIDE });
        expect(r.statusCode).toBe(401);
        expect(r.json()).toEqual({ error: 'immigration_required', border: '/api/v1/immigration/admit' });
        expect(lookupClass('HEAD', '/api/v1/grid/status')).toBe('outside');
    });

    it('a signed-in person with no pass is refused inside; with a pass, allowed', async () => {
        h = makeHarness({ mode: 'enforce' });
        const session = { [COOKIE_NAME]: await sessionCookie(HUMAN) };
        expect((await h.app.inject({ method: 'GET', url: INSIDE, cookies: session })).statusCode).toBe(401);
        const pass = await passCookie(h);
        expect((await h.app.inject({ method: 'GET', url: INSIDE, cookies: { ...session, noesis_pass: pass } })).statusCode).toBe(200);
        expect((await h.app.inject({ method: 'GET', url: INSIDE, cookies: { noesis_pass: pass } })).statusCode).toBe(200);
        // someone else's session + this pass: the pass belongs to alice, the session to bob → not a visitor as bob
        const bob = { [COOKIE_NAME]: await sessionCookie('did:noesis:human:bob'), noesis_pass: pass };
        expect((await h.app.inject({ method: 'GET', url: INSIDE, cookies: bob })).statusCode).toBe(401);
    });

    it('RF1 (grid side): a pass expiring mid-visit → inside 401 immigration_required, outside still 200', async () => {
        h = makeHarness({ mode: 'enforce' });
        const pass = await passCookie(h);
        expect((await h.app.inject({ method: 'GET', url: INSIDE, cookies: { noesis_pass: pass } })).statusCode).toBe(200);
        h.advance(DEFAULT_PASS_TTL_MS);
        const r = await h.app.inject({ method: 'GET', url: INSIDE, cookies: { noesis_pass: pass } });
        expect(r.statusCode).toBe(401);
        expect(r.json().error).toBe('immigration_required');
        expect((await h.app.inject({ method: 'GET', url: '/api/v1/immigration/info', cookies: { noesis_pass: pass } })).statusCode).toBe(200);
    });

    it('a pass holder Genesis froze or exiled since the pass was issued is no longer let in', async () => {
        h = makeHarness({ mode: 'enforce' });
        const pass = await passCookie(h);
        h.standing.set(HUMAN, { exiledFrom: [{ grid: 'genesis', kind: 'exile' }] });
        h.advance(6_000); // past the gate's standing cache
        expect((await h.app.inject({ method: 'GET', url: INSIDE, cookies: { noesis_pass: pass } })).statusCode).toBe(401);
    });

    it('a citizen person (in-force Civic-DID) passes on citizenship; frozen → 409; exiled → 403', async () => {
        h = makeHarness({ mode: 'enforce' });
        const session = { [COOKIE_NAME]: await sessionCookie(HUMAN) };
        h.standing.set(HUMAN, { citizenOf: ['Genesis'] });
        expect((await h.app.inject({ method: 'GET', url: INSIDE, cookies: session })).statusCode).toBe(200);
        await h.app.close();
        h = makeHarness({ mode: 'enforce' });
        h.standing.set(HUMAN, { frozenIn: ['genesis'] });
        expect((await h.app.inject({ method: 'GET', url: INSIDE, cookies: session })).statusCode).toBe(409);
        await h.app.close();
        h = makeHarness({ mode: 'enforce' });
        h.standing.set(HUMAN, { citizenOf: ['genesis'], exiledFrom: [{ grid: 'genesis', kind: 'exile' }] });
        expect((await h.app.inject({ method: 'GET', url: INSIDE, cookies: session })).statusCode).toBe(403);
    });

    it('a Civic-DID bearer passes; frozen (presence) → 409', async () => {
        const civic = 'did:civic:noesis:nous:c1';
        h = makeHarness({ mode: 'enforce', services: { presenceService: { isFrozen: async (d: string) => d === 'did:civic:noesis:nous:frozen' } as never } });
        expect((await h.app.inject({ method: 'GET', url: INSIDE, headers: { authorization: `Bearer ${await civicBearer(civic)}` } })).statusCode).toBe(200);
        expect((await h.app.inject({ method: 'GET', url: INSIDE, headers: { authorization: `Bearer ${await civicBearer('did:civic:noesis:nous:frozen')}` } })).statusCode).toBe(409);
    });

    it('operator-scoped prefixes and operator_only routes keep their own gate (exempt from the pass)', async () => {
        h = makeHarness({ mode: 'enforce' });
        const r = await h.app.inject({ method: 'GET', url: '/api/v1/admin/config' });
        expect(r.json()?.error).not.toBe('immigration_required');
        const op = await h.app.inject({ method: 'GET', url: '/api/v1/operator/me/nous', cookies: { [COOKIE_NAME]: await sessionCookie(HUMAN) } });
        expect(op.json()?.error).not.toBe('immigration_required');
    });

    it('a visitor may read inside but may not do a citizen act (land, build, vote, bills, civic work)', async () => {
        h = makeHarness({ mode: 'enforce' });
        const pass = await passCookie(h);
        for (const [method, url] of [
            ['POST', '/api/v1/civic/parcels/x/purchase'], ['POST', '/api/v1/civic/parcels/x/build'],
            ['POST', '/api/v1/civic/parcels/x/interior/extend'], ['POST', '/api/v1/governance/propose'],
            ['POST', '/api/v1/gov/bill/draft'], ['POST', '/api/v1/procurement/notices/n/bids'],
        ] as const) {
            const r = await h.app.inject({ method, url, cookies: { noesis_pass: pass }, payload: {} });
            expect([url, r.statusCode]).toEqual([url, 401]);
            expect(r.json().error).toBe('did_required');
        }
    });

    it('every citizen-only act is a civic_did_required or government_only route', () => {
        for (const key of [
            'POST /api/v1/civic/parcels/:id/purchase', 'POST /api/v1/civic/parcels/:id/build',
            'POST /api/v1/civic/parcels/:id/build-from-blueprint', 'POST /api/v1/civic/parcels/:id/interior/extend',
            'POST /api/v1/governance/propose', 'POST /api/v1/governance/commit', 'POST /api/v1/governance/reveal',
            'POST /api/v1/gov/bill/draft', 'POST /api/v1/gov/bill/:id/cosponsor', 'POST /api/v1/gov/law/enact',
            'POST /api/v1/procurement/notices/:noticeId/bids',
        ]) {
            expect([key, ['civic_did_required', 'government_only'].includes(ROUTE_DID_POLICY[key])]).toEqual([key, true]);
            expect(lookupClass(key.split(' ')[0], key.split(' ')[1])).toBe('inside');
        }
    });

    it('a non-citizen Nous Brain with a live pass is a visitor (R-B1): its Brain JWT reads inside', async () => {
        const NOUS = 'did:noesis:nous:wanderer';
        h = makeHarness({ mode: 'enforce', services: { civicDidStore: { getByExistenceDid: async () => null, get: async () => null } as never } });
        h.standing.set(NOUS, {});
        // Brain JWT: EdDSA signed with its Brain key, iss = existence-DID
        const kp = await generateKeyPair('EdDSA', { crv: 'Ed25519', extractable: true });
        const pub = await exportJWK(kp.publicKey);
        h.brains.keys.set(NOUS, { publicKeyJwk: { kty: 'OKP', crv: 'Ed25519', x: pub.x }, revoked: false });
        const jwt = await new SignJWT({}).setProtectedHeader({ alg: 'EdDSA' }).setIssuer(NOUS).setSubject('did:civic:noesis:nous:none')
            .setIssuedAt().setExpirationTime('1h').sign(kp.privateKey);
        const auth = { authorization: `Bearer ${jwt}` };
        expect((await h.app.inject({ method: 'GET', url: INSIDE, headers: auth })).statusCode).toBe(401);
        await h.immigration.passes.issuePass(NOUS, 'genesis');
        expect((await h.app.inject({ method: 'GET', url: INSIDE, headers: auth })).statusCode).toBe(200);
        // but not a civic act
        expect((await h.app.inject({ method: 'POST', url: '/api/v1/gov/bill/draft', headers: auth, payload: {} })).statusCode).toBe(401);
    });
});

describe('inside gate — report mode (R-B3 default)', () => {
    it('logs what it would refuse and lets it through', async () => {
        const lines: string[] = [];
        const out = await runInsideGate({ method: 'GET', routePath: INSIDE, policy: 'public', cls: 'inside', ctx: null },
            { mode: 'report', citizenState: async () => 'none', log: (l) => lines.push(l) });
        expect(out.enforced).toBe(false);
        expect(lines).toEqual(['[immigration] would refuse GET /api/v1/grid/regions (immigration_required, tier=anonymous)']);
        h = makeHarness({ mode: 'report' });
        expect((await h.app.inject({ method: 'GET', url: INSIDE })).statusCode).toBe(200);
    });

    it('the mode is enforce only when GRID_IMMIGRATION_MODE says exactly "enforce"', async () => {
        const { immigrationModeFrom } = await import('../../src/immigration/service.js');
        expect(immigrationModeFrom(undefined)).toBe('report');
        expect(immigrationModeFrom('ENFORCE')).toBe('report');
        expect(immigrationModeFrom('enforce ')).toBe('report');
        expect(immigrationModeFrom('enforce')).toBe('enforce');
    });

    it('gateDecision: a lookup error is a refusal, never a pass', () => {
        expect(gateDecision({ cls: 'inside', exempt: false, ctx: { did: HUMAN, tier: 'human_visitor' }, citizen: 'error' }))
            .toEqual({ allow: false, status: 503, error: 'immigration_unavailable' });
    });
});

describe('P-IMM-06 (example) — the civic obligation never denies or charges a visitor', () => {
    it('civicDutyDenies is false for a visitor, whatever the route', async () => {
        const pool = { query: async () => { throw new Error('must not be asked'); } } as never;
        expect(await civicDutyDenies(pool, 'Genesis', 'POST', '/api/v1/market/listing/:id/bid', { did: HUMAN, tier: 'visitor' })).toBe(false);
    });
});
