/**
 * P-GOVGATE-01..03 — the government_only gate (2026-12-09). The gate used to demand a court
 * order on every Polis-only route, so the treasury could not pay under a law (/irs/disburse
 * answered court_conviction_ref_required to a legislation session).
 *   P-GOVGATE-01 a court-order route (revoke a Civic-DID or a Brain token, dissolve a business)
 *                passes only a Polis session carrying a court_conviction_ref — also by its raw path.
 *   P-GOVGATE-02 every other government_only route passes a Polis session carrying a
 *                legislation_ref or a court_conviction_ref, and refuses one carrying neither.
 *   P-GOVGATE-03 a session not issued as the Polis passes no route.
 * Generated claims over every government_only route in ROUTE_DID_POLICY, then the real server hook.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fc from 'fast-check';
import type { FastifyInstance } from 'fastify';
import { ROUTE_DID_POLICY } from '../../src/api/policy.js';
import {
    COURT_ORDER_ROUTES, GOV_SESSION_ISSUER_DID, isCourtOrderRoute, polisGate, verifyPolisGate,
} from '../../src/civic-registry/government-session.js';
import { startSession } from '../../src/api/portal/auth.js';
import { buildServer } from '../../src/api/server.js';
import { WorldClock } from '../../src/clock/ticker.js';
import { SpatialMap } from '../../src/space/map.js';
import { LogosEngine } from '../../src/logos/engine.js';
import { AuditChain } from '../../src/audit/chain.js';
import { NousRegistry } from '../../src/registry/registry.js';

const SEED = Number(process.env.FC_SEED ?? Date.now() % 2 ** 31);
const RUNS = Number(process.env.FC_RUNS ?? 10_000);
const cfg = { seed: SEED, numRuns: RUNS };

const GOV_ROUTES = Object.entries(ROUTE_DID_POLICY).filter(([, p]) => p === 'government_only').map(([k]) => k);
const COURT = GOV_ROUTES.filter((k) => COURT_ORDER_ROUTES.has(k));
const LAW = GOV_ROUTES.filter((k) => !COURT_ORDER_ROUTES.has(k));

const ref = fc.option(fc.oneof(fc.constant(''), fc.string({ minLength: 1, maxLength: 20 }), fc.integer()), { nil: undefined });
const iss = fc.oneof(fc.constant(GOV_SESSION_ISSUER_DID), fc.constant('did:noesis:human:0xop'), fc.string({ maxLength: 12 }));
const claims = fc.record({ iss, court_conviction_ref: ref, legislation_ref: ref }, { requiredKeys: [] });
const has = (v: unknown) => typeof v === 'string' && v.length > 0;

/** The spec, written out independently of the code. */
function expected(c: Record<string, unknown>, court: boolean): boolean {
    if (c['iss'] !== GOV_SESSION_ISSUER_DID) return false;                       // P-GOVGATE-03
    if (court) return has(c['court_conviction_ref']);                             // P-GOVGATE-01
    return has(c['court_conviction_ref']) || has(c['legislation_ref']);           // P-GOVGATE-02
}

describe('P-GOVGATE-01..03 the Polis gate', () => {
    it('the court-order routes are exactly the three, all government_only', () => {
        expect(COURT.sort()).toEqual([...COURT_ORDER_ROUTES].sort());
        expect(LAW).toContain('POST /api/v1/irs/disburse');
        expect(LAW.length).toBeGreaterThan(20);
    });

    it(`every government_only route × any claims (seed ${SEED})`, () => {
        console.log(`[P-GOVGATE] seed=${SEED} runs=${RUNS} routes=${GOV_ROUTES.length} court=${COURT.length}`);
        fc.assert(fc.property(fc.constantFrom(...GOV_ROUTES), claims, (route, c) => {
            const r = polisGate(c, route);
            expect(r.ok).toBe(expected(c, COURT_ORDER_ROUTES.has(route)));
        }), cfg);
        expect(polisGate(null, LAW[0]!).ok).toBe(false);
    });

    it(`a raw court-order path is judged as a court-order route (seed ${SEED})`, () => {
        const seg = fc.stringMatching(/^[A-Za-z0-9:._-]{1,40}$/);
        fc.assert(fc.property(fc.constantFrom(...COURT), seg, claims, (t, s, c) => {
            const raw = t.replace(/:[A-Za-z]+/g, s);
            expect(isCourtOrderRoute(raw)).toBe(true);
            expect(polisGate(c, raw).ok).toBe(expected(c, true));
        }), cfg);
        expect(isCourtOrderRoute('POST /api/v1/registry/civic-did/a/b/revoke')).toBe(false);
        expect(isCourtOrderRoute('GET /api/v1/registry/civic-did/x/revoke')).toBe(false);
    });

    it('the session store path: a law session passes a law route, never a court route', async () => {
        const law = `Bearer ${await startSession({ iss: GOV_SESSION_ISSUER_DID, legislation_ref: 'law-1' }, 600)}`;
        const court = `Bearer ${await startSession({ iss: GOV_SESSION_ISSUER_DID, court_conviction_ref: 'case-1' }, 600)}`;
        expect((await verifyPolisGate(law, 'POST /api/v1/irs/disburse')).ok).toBe(true);
        expect(await verifyPolisGate(law, 'POST /api/v1/brain/token/revoke')).toEqual({ ok: false, reason: 'court_conviction_ref_required' });
        expect((await verifyPolisGate(court, 'POST /api/v1/brain/token/revoke')).ok).toBe(true);
        expect(await verifyPolisGate('Bearer ps1_not-a-session', 'POST /api/v1/irs/disburse')).toEqual({ ok: false, reason: 'court_order_required' });
        expect(await verifyPolisGate(undefined, 'POST /api/v1/irs/disburse')).toEqual({ ok: false, reason: 'court_order_required' });
    });
});

describe('P-GOVGATE on the real server hook', () => {
    let app: FastifyInstance;
    beforeAll(async () => {
        app = buildServer({
            clock: new WorldClock({ tickRateMs: 100_000 }), space: new SpatialMap(), logos: new LogosEngine(),
            audit: new AuditChain(), gridName: 'genesis', registry: new NousRegistry(),
        });
        await app.ready();
    });
    afterAll(async () => { await app.close(); });

    const post = async (url: string, auth: string, body: object) =>
        app.inject({ method: 'POST', url, headers: { authorization: auth }, payload: body });

    it('a law session reaches /irs/disburse (the gate no longer asks it for a court order)', async () => {
        const law = `Bearer ${await startSession({ iss: GOV_SESSION_ISSUER_DID, legislation_ref: 'law-1' }, 600)}`;
        const res = await post('/api/v1/irs/disburse', law, { amount_wei: '1', recipient_civic_did: 'did:civic:noesis:x' });
        // Past the gate: this test server has no database, so the handler answers 503.
        expect(res.statusCode).toBe(503);
        const none = `Bearer ${await startSession({ iss: GOV_SESSION_ISSUER_DID }, 600)}`;
        const refused = await post('/api/v1/irs/disburse', none, {});
        expect(refused.statusCode).toBe(403);
        expect(refused.json()).toEqual({ error: 'legislation_ref_required' });
    });

    it('a law session is refused on every court-order route; a court session passes', async () => {
        const law = `Bearer ${await startSession({ iss: GOV_SESSION_ISSUER_DID, legislation_ref: 'law-1' }, 600)}`;
        const court = `Bearer ${await startSession({ iss: GOV_SESSION_ISSUER_DID, court_conviction_ref: 'case-1' }, 600)}`;
        for (const url of ['/api/v1/registry/civic-did/did:civic:noesis:x/revoke', '/api/v1/registry/business-did/did:biz:noesis:x/dissolve', '/api/v1/brain/token/revoke']) {
            const r = await post(url, law, {});
            expect(r.statusCode).toBe(403);
            expect(r.json()).toEqual({ error: 'court_conviction_ref_required' });
            expect((await post(url, court, {})).statusCode).not.toBe(403);
        }
    });

    it('an operator session passes no Polis route', async () => {
        const op = `Bearer ${await startSession({ iss: 'did:noesis:human:0xop', legislation_ref: 'l', court_conviction_ref: 'c' }, 600)}`;
        for (const url of ['/api/v1/irs/disburse', '/api/v1/brain/token/revoke']) {
            expect((await post(url, op, {})).statusCode).toBe(403);
        }
    });
});
