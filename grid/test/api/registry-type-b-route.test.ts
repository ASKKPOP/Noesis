/**
 * Phase 37b Type B Registry (Plan 1 & Plan 2) — α charter + β sponsor routes,
 * sponsor AuthZ, atomic treasury refund, and concurrent double-refund regression tests.
 */
import { describe, it, expect } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { registerRegistryTypeBRoutes } from '../../src/api/routes/registry-type-b.js';
import { makeTypeBRegistryPool, type TypeBRegistryPool, type TypeBRow } from '../helpers/type-b-registry-pool.js';
import type { GridServices } from '../../src/api/server.js';
import type { DIDContext } from '../../src/api/preHandlers/types.js';
import { AuditChain } from '../../src/audit/chain.js';

const SPONSOR = 'did:civic:noesis:founder';
const OTHER_CIVIC = 'did:civic:noesis:attacker';

interface TestApp {
    app: FastifyInstance;
    db: TypeBRegistryPool;
    audit: AuditChain;
}

function makeApp(seedRows: TypeBRow[], ctx: DIDContext | null, transferOk = true, tickVal = 999999, verified = true): TestApp {
    const db = makeTypeBRegistryPool();
    for (const row of seedRows) db.seedRow(row);
    if (transferOk) {
        db.seedAccount(SPONSOR, 1_000_000);
        db.seedTreasury(1_000_000);
    }
    const audit = new AuditChain();
    const services = { gridName: 'genesis', currentTick: () => tickVal, pool: db.pool, audit } as unknown as GridServices;
    const app = Fastify({ logger: false });
    app.addHook('onRequest', async (req) => { req.didContext = ctx ?? undefined; });
    registerRegistryTypeBRoutes(app, services, verified ? async () => 'met' : undefined);
    return { app, db, audit };
}

const GOV: DIDContext = { did: 'did:gov:noesis:session', tier: 'government' };
const CIVIC: DIDContext = { did: SPONSOR, tier: 'civic_member' };
const OTHER: DIDContext = { did: OTHER_CIVIC, tier: 'civic_member' };
const VISITOR: DIDContext = { did: 'did:noesis:visitor:guest', tier: 'visitor' };

function alphaRow(overrides: Partial<TypeBRow> = {}): TypeBRow {
    return {
        grid_name: 'genesis',
        request_id: 'req1',
        ceremony: 'alpha',
        status: 'pending_review',
        type_b_did: 'x',
        sponsor_did: 'did:civic:noesis:s',
        purpose: 'charter',
        bond_amount: 0,
        filed_tick: 0,
        eligible_tick: 9_999_999,
        ...overrides,
    };
}

function issuedBetaRow(overrides: Partial<TypeBRow> = {}): TypeBRow {
    return {
        grid_name: 'genesis',
        request_id: 'req1',
        ceremony: 'beta',
        status: 'issued',
        type_b_did: 'did:noesis:nous:typeb:b',
        sponsor_did: SPONSOR,
        purpose: 'maker',
        bond_amount: 1000,
        filed_tick: 0,
        eligible_tick: 0,
        ...overrides,
    };
}

describe('Polis-α /charter', () => {
    it('201 files a charter (Foundation)', async () => {
        const { app } = makeApp([], GOV);
        const res = await app.inject({ method: 'POST', url: '/api/v1/registry/type-b/charter', payload: { purpose: 'a librarian', sponsor_did: 'did:civic:noesis:s' } });
        expect(res.statusCode).toBe(201);
        expect(res.json().status).toBe('pending_review');
        await app.close();
    });
    it('403 for non-Government', async () => {
        const { app } = makeApp([], CIVIC);
        const res = await app.inject({ method: 'POST', url: '/api/v1/registry/type-b/charter', payload: { purpose: 'x', sponsor_did: 'did:civic:noesis:s' } });
        expect(res.statusCode).toBe(403);
        await app.close();
    });
    it('429 when the quarter limit is hit', async () => {
        const five = Array.from({ length: 5 }, (_, i) => alphaRow({ request_id: `a-${i}`, filed_tick: 999990 + i }));
        const { app } = makeApp(five, GOV);
        const res = await app.inject({ method: 'POST', url: '/api/v1/registry/type-b/charter', payload: { purpose: 'x', sponsor_did: 'did:civic:noesis:s' } });
        expect(res.statusCode).toBe(429);
        await app.close();
    });
    it('425 approving before the review window', async () => {
        const { app } = makeApp([alphaRow()], GOV);
        const res = await app.inject({ method: 'POST', url: '/api/v1/registry/type-b/charter/req1/approve' });
        expect(res.statusCode).toBe(425);
        await app.close();
    });
});

describe('Polis-β /sponsor', () => {
    it('201 posts a sufficient bond', async () => {
        const { app } = makeApp([], CIVIC, true);
        const res = await app.inject({ method: 'POST', url: '/api/v1/registry/type-b/sponsor', payload: { purpose: 'a maker', bond_amount: 1000 } });
        expect(res.statusCode).toBe(201);
        expect(res.json().status).toBe('comment_window');
        await app.close();
    });
    it('400 when the bond is below the required amount', async () => {
        const { app } = makeApp([], CIVIC, true);
        const res = await app.inject({ method: 'POST', url: '/api/v1/registry/type-b/sponsor', payload: { purpose: 'x', bond_amount: 500 } });
        expect(res.statusCode).toBe(400);
        expect(res.json().error).toBe('insufficient_bond');
        await app.close();
    });
    it('402 when the sponsor cannot afford the bond', async () => {
        const { app } = makeApp([], CIVIC, false);
        const res = await app.inject({ method: 'POST', url: '/api/v1/registry/type-b/sponsor', payload: { purpose: 'x', bond_amount: 1000 } });
        expect(res.statusCode).toBe(402);
        await app.close();
    });
    it('401 for a non-civic caller', async () => {
        const { app } = makeApp([], GOV);
        const res = await app.inject({ method: 'POST', url: '/api/v1/registry/type-b/sponsor', payload: { purpose: 'x', bond_amount: 1000 } });
        expect(res.statusCode).toBe(401);
        await app.close();
    });
});

describe('Plan 2 — bond refund / slash / γ-spawn routes', () => {
    it('P-GOALBOND-01: no trusted evidence means held bond, irrespective of legacy request body', async () => {
        for (const ctx of [CIVIC, GOV]) {
            const { app, db, audit } = makeApp([issuedBetaRow()], ctx, true, 99_999_999, false);
            for (const payload of [{}, { meets_minimums: true }, { meets_minimums: false }]) {
                const res = await app.inject({ method: 'POST', url: '/api/v1/registry/type-b/req1/bond-refund', payload });
                expect(res.statusCode).toBe(409);
                expect(res.json()).toEqual({ error: 'eligibility_unverified' });
            }
            expect(db.getRow('genesis', 'req1')?.bond_amount).toBe(1000);
            expect(db.treasuryOf()).toBe(1_000_000n);
            expect(db.balanceOf(SPONSOR)).toBe(1_000_000n);
            expect(audit.query({ eventType: 'registry.sponsorship_bond_refunded' })).toHaveLength(0);
            await app.close();
        }
    });
    it('201 refunds a bond after 12mo (and settles treasury→sponsor atomically)', async () => {
        const { app, db } = makeApp([issuedBetaRow()], CIVIC, true, 99_999_999);
        const res = await app.inject({ method: 'POST', url: '/api/v1/registry/type-b/req1/bond-refund', payload: {} });
        expect(res.statusCode).toBe(201);
        expect(res.json().status).toBe('bond_refunded');
        expect(db.treasuryOf()).toBe(999_000n);
        expect(db.balanceOf(SPONSOR)).toBe(1_001_000n);
        await app.close();
    });
    it('403 not_sponsor when a different civic_member tries to refund another sponsor bond', async () => {
        const { app, db } = makeApp([issuedBetaRow()], OTHER, true, 99_999_999);
        const res = await app.inject({ method: 'POST', url: '/api/v1/registry/type-b/req1/bond-refund', payload: {} });
        expect(res.statusCode).toBe(403);
        expect(res.json().error).toBe('not_sponsor');
        expect(db.treasuryOf()).toBe(1_000_000n);
        expect(db.balanceOf(SPONSOR)).toBe(1_000_000n);
        expect(db.getRow('genesis', 'req1')?.bond_amount).toBe(1000);
        await app.close();
    });
    it('403 when a visitor tier tries to refund a bond', async () => {
        const { app, db } = makeApp([issuedBetaRow()], VISITOR, true, 99_999_999);
        const res = await app.inject({ method: 'POST', url: '/api/v1/registry/type-b/req1/bond-refund', payload: {} });
        expect(res.statusCode).toBe(403);
        expect(db.treasuryOf()).toBe(1_000_000n);
        await app.close();
    });
    it('201 allows government to refund on behalf of sponsor (credits sponsor, not gov)', async () => {
        const { app, db } = makeApp([issuedBetaRow()], GOV, true, 99_999_999);
        const res = await app.inject({ method: 'POST', url: '/api/v1/registry/type-b/req1/bond-refund', payload: {} });
        expect(res.statusCode).toBe(201);
        expect(db.treasuryOf()).toBe(999_000n);
        expect(db.balanceOf(SPONSOR)).toBe(1_001_000n);
        expect(db.balanceOf(GOV.did)).toBe(0n);
        await app.close();
    });
    it('concurrent POST /bond-refund burst refunds exactly once (no treasury drain)', async () => {
        const { app, db, audit } = makeApp([issuedBetaRow()], CIVIC, true, 99_999_999);
        const responses = await Promise.all(
            Array.from({ length: 10 }, () => app.inject({ method: 'POST', url: '/api/v1/registry/type-b/req1/bond-refund', payload: {} })),
        );
        expect(responses.filter((r) => r.statusCode === 201)).toHaveLength(1);
        expect(responses.filter((r) => r.statusCode === 409)).toHaveLength(9);
        expect(db.treasuryOf()).toBe(999_000n);
        expect(db.balanceOf(SPONSOR)).toBe(1_001_000n);
        expect(audit.query({ eventType: 'registry.sponsorship_bond_refunded' })).toHaveLength(1);
        await app.close();
    });
    it('409 insufficient_treasury_wei rolls back bond_amount so bond is not lost', async () => {
        const { app, db } = makeApp([issuedBetaRow()], CIVIC, false, 99_999_999);
        db.seedTreasury(500);
        const res = await app.inject({ method: 'POST', url: '/api/v1/registry/type-b/req1/bond-refund', payload: {} });
        expect(res.statusCode).toBe(409);
        expect(res.json().error).toBe('insufficient_treasury_wei');
        expect(db.getRow('genesis', 'req1')?.bond_amount).toBe(1000);
        expect(db.treasuryOf()).toBe(500n);
        await app.close();
    });
    it('425 refunding before the 12mo window', async () => {
        const { app } = makeApp([issuedBetaRow()], CIVIC, true, 100);
        const res = await app.inject({ method: 'POST', url: '/api/v1/registry/type-b/req1/bond-refund', payload: {} });
        expect(res.statusCode).toBe(425);
        await app.close();
    });
    it('201 slashes a bond (Government)', async () => {
        const { app } = makeApp([issuedBetaRow()], GOV);
        const res = await app.inject({ method: 'POST', url: '/api/v1/registry/type-b/req1/bond-slash' });
        expect(res.statusCode).toBe(201);
        expect(res.json().status).toBe('bond_slashed');
        await app.close();
    });
    it('403 slashing as a non-Government caller', async () => {
        const { app } = makeApp([issuedBetaRow()], CIVIC);
        const res = await app.inject({ method: 'POST', url: '/api/v1/registry/type-b/req1/bond-slash' });
        expect(res.statusCode).toBe(403);
        await app.close();
    });
    it('🔒 403 forbidden_in_v3.0 for Polis-γ spawn (gated to v3.1+)', async () => {
        const { app } = makeApp([], CIVIC);
        const res = await app.inject({ method: 'POST', url: '/api/v1/registry/type-b/spawn', payload: { purpose: 'x' } });
        expect(res.statusCode).toBe(403);
        expect(res.json().error).toBe('forbidden_in_v3.0');
        await app.close();
    });
});
