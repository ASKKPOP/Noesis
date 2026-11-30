/**
 * Phase 47 Police v3 (Plan 1) — complaint + investigation routes.
 *
 *   POST /api/v1/police/complaint                          (POL-01)
 *   POST /api/v1/police/complaint/:complaintId/investigate (POL-02)
 *   GET  /api/v1/police/complaints
 *
 * civic_member-gated; no operator/Police-direct sanction path (D-V3-18).
 */
import { describe, it, expect, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Pool, RowDataPacket } from 'mysql2/promise';
import { AuditChain } from '../../src/audit/chain.js';
import { registerPoliceRoutes } from '../../src/api/routes/police.js';
import type { GridServices } from '../../src/api/server.js';
import type { DIDContext } from '../../src/api/preHandlers/types.js';

const ALICE = 'did:civic:noesis:alice';
const BOB = 'did:civic:noesis:bob';
const LAW = '11111111-1111-4111-8111-111111111111';
const aliceCtx = (): DIDContext => ({ did: ALICE, tier: 'civic_member' });

function app(opts: { ctx?: DIDContext | null; rows?: unknown[]; markFrozen?: ReturnType<typeof vi.fn>; markUnfrozen?: ReturnType<typeof vi.fn> }): FastifyInstance {
    const query = vi.fn().mockResolvedValue([(opts.rows ?? []) as RowDataPacket[], {}]);
    // recordSanction runs in a transaction on one connection; the connection shares `query`.
    const getConnection = async () => ({ query, beginTransaction: vi.fn(), commit: vi.fn(), rollback: vi.fn(), release: vi.fn() });
    const pool = { query, getConnection } as unknown as Pool;
    const civicDidStore = { markFrozen: opts.markFrozen ?? vi.fn(async () => true), markUnfrozen: opts.markUnfrozen ?? vi.fn(async () => true) };
    const services = { gridName: 'genesis', currentTick: () => 5, pool, audit: new AuditChain(), civicDidStore } as unknown as GridServices;
    const a = Fastify({ logger: false });
    if (opts.ctx !== undefined) a.addHook('onRequest', async (req) => { req.didContext = opts.ctx ?? undefined; });
    registerPoliceRoutes(a, services);
    return a;
}
const INV = '44444444-4444-4444-8444-444444444444';
const CHG = '55555555-5555-4555-8555-555555555555';
const govCtx = (): DIDContext => ({ did: 'did:gov:noesis:session', tier: 'government' });
const convictedCharge = { charge_id: CHG, investigation_id: INV, accused_civic_did: BOB, alleged_law_id: LAW, recommended_sanction: 'freeze', status: 'convicted', gov_session_id: null };

describe('POST /api/v1/police/complaint (POL-01)', () => {
    it('201 with a complaint_id for a valid complaint', async () => {
        const a = app({ ctx: aliceCtx() });
        const res = await a.inject({ method: 'POST', url: '/api/v1/police/complaint', payload: { accused_civic_did: BOB, cited_law_id: LAW, evidence_event_ids: ['e1', 'e2'] } });
        expect(res.statusCode).toBe(201);
        expect(res.json().complaint_id).toMatch(/^[0-9a-f-]{36}$/i);
        await a.close();
    });
    it('401 without civic context', async () => {
        const a = app({ ctx: null });
        const res = await a.inject({ method: 'POST', url: '/api/v1/police/complaint', payload: { accused_civic_did: BOB, cited_law_id: LAW } });
        expect(res.statusCode).toBe(401);
        await a.close();
    });
    it('400 on an invalid accused DID', async () => {
        const a = app({ ctx: aliceCtx() });
        const res = await a.inject({ method: 'POST', url: '/api/v1/police/complaint', payload: { accused_civic_did: 'nope', cited_law_id: LAW } });
        expect(res.statusCode).toBe(400);
        await a.close();
    });
    it('400 when accusing yourself', async () => {
        const a = app({ ctx: aliceCtx() });
        const res = await a.inject({ method: 'POST', url: '/api/v1/police/complaint', payload: { accused_civic_did: ALICE, cited_law_id: LAW } });
        expect(res.statusCode).toBe(400);
        expect(res.json().error).toBe('cannot_accuse_self');
        await a.close();
    });
    it('400 on an invalid cited_law_id', async () => {
        const a = app({ ctx: aliceCtx() });
        const res = await a.inject({ method: 'POST', url: '/api/v1/police/complaint', payload: { accused_civic_did: BOB, cited_law_id: 'not-a-uuid' } });
        expect(res.statusCode).toBe(400);
        await a.close();
    });
});

describe('POST /api/v1/police/complaint/:id/investigate (POL-02)', () => {
    const CID = '22222222-2222-4222-8222-222222222222';
    it('201 opening an investigation on a filed complaint', async () => {
        const a = app({ ctx: aliceCtx(), rows: [{ complaint_id: CID, accused_civic_did: BOB, cited_law_id: LAW, status: 'filed', filed_at_tick: 1 }] });
        const res = await a.inject({ method: 'POST', url: `/api/v1/police/complaint/${CID}/investigate` });
        expect(res.statusCode).toBe(201);
        expect(res.json().investigation_id).toMatch(/^[0-9a-f-]{36}$/i);
        await a.close();
    });
    it('404 for an unknown complaint', async () => {
        const a = app({ ctx: aliceCtx(), rows: [] });
        const res = await a.inject({ method: 'POST', url: `/api/v1/police/complaint/${CID}/investigate` });
        expect(res.statusCode).toBe(404);
        await a.close();
    });
    it('409 when the complaint is not in filed status', async () => {
        const a = app({ ctx: aliceCtx(), rows: [{ complaint_id: CID, status: 'investigating' }] });
        const res = await a.inject({ method: 'POST', url: `/api/v1/police/complaint/${CID}/investigate` });
        expect(res.statusCode).toBe(409);
        await a.close();
    });
});

describe('GET /api/v1/police/complaints', () => {
    it('returns the list for a civic member', async () => {
        const a = app({ ctx: aliceCtx(), rows: [{ complaint_id: '33333333-3333-4333-8333-333333333333', accused_civic_did: BOB, cited_law_id: LAW, status: 'filed', filed_at_tick: 1 }] });
        const res = await a.inject({ method: 'GET', url: '/api/v1/police/complaints' });
        expect(res.statusCode).toBe(200);
        expect(res.json().count).toBe(1);
        await a.close();
    });
    it('401 without civic context', async () => {
        const a = app({ ctx: null });
        const res = await a.inject({ method: 'GET', url: '/api/v1/police/complaints' });
        expect(res.statusCode).toBe(401);
        await a.close();
    });
});

describe('POST /api/v1/police/charge (POL-03)', () => {
    it('201 filing charges', async () => {
        const a = app({ ctx: aliceCtx() });
        const res = await a.inject({ method: 'POST', url: '/api/v1/police/charge', payload: { investigation_id: INV, accused_civic_did: BOB, alleged_law_id: LAW, recommended_sanction: 'freeze', evidence_event_ids: ['e1'] } });
        expect(res.statusCode).toBe(201);
        expect(res.json().charge_id).toMatch(/^[0-9a-f-]{36}$/i);
        await a.close();
    });
    it('400 on an invalid recommended_sanction', async () => {
        const a = app({ ctx: aliceCtx() });
        const res = await a.inject({ method: 'POST', url: '/api/v1/police/charge', payload: { investigation_id: INV, accused_civic_did: BOB, alleged_law_id: LAW, recommended_sanction: 'execute' } });
        expect(res.statusCode).toBe(400);
        await a.close();
    });
});

describe('POST /api/v1/police/charge/:id/convict (Government only)', () => {
    const GS = '66666666-6666-4666-8666-666666666666';
    it('Government convicts a filed charge', async () => {
        const a = app({ ctx: govCtx(), rows: [{ charge_id: CHG, status: 'filed', accused_civic_did: BOB, recommended_sanction: 'freeze' }] });
        const res = await a.inject({ method: 'POST', url: `/api/v1/police/charge/${CHG}/convict`, payload: { convicted: true, gov_session_id: GS } });
        expect(res.statusCode).toBe(200);
        expect(res.json().status).toBe('convicted');
        await a.close();
    });
    it('403 when the caller is not Government (civic member cannot convict)', async () => {
        const a = app({ ctx: aliceCtx(), rows: [{ charge_id: CHG, status: 'filed' }] });
        const res = await a.inject({ method: 'POST', url: `/api/v1/police/charge/${CHG}/convict`, payload: { convicted: true, gov_session_id: GS } });
        expect(res.statusCode).toBe(403);
        await a.close();
    });
});

describe('POST /api/v1/police/charge/:id/execute-sanction (POL-04)', () => {
    it('🔒 403 no_conviction — a sanction CANNOT be executed without a Government conviction', async () => {
        const a = app({ ctx: aliceCtx(), rows: [{ ...convictedCharge, status: 'filed' }] }); // not convicted
        const res = await a.inject({ method: 'POST', url: `/api/v1/police/charge/${CHG}/execute-sanction`, payload: { sanction_type: 'freeze' } });
        expect(res.statusCode).toBe(403);
        expect(res.json().error).toBe('no_conviction');
        await a.close();
    });
    it('201 executing a freeze on a convicted charge — and the accused DID is frozen', async () => {
        const markFrozen = vi.fn(async () => true);
        const a = app({ ctx: aliceCtx(), rows: [convictedCharge], markFrozen });
        const res = await a.inject({ method: 'POST', url: `/api/v1/police/charge/${CHG}/execute-sanction`, payload: { sanction_type: 'freeze', duration_ticks: 1000 } });
        expect(res.statusCode).toBe(201);
        expect(res.json().sanction_type).toBe('freeze');
        expect(markFrozen).toHaveBeenCalledWith('genesis', BOB, 5);
        await a.close();
    });
    it('404 for an unknown charge', async () => {
        const a = app({ ctx: aliceCtx(), rows: [] });
        const res = await a.inject({ method: 'POST', url: `/api/v1/police/charge/${CHG}/execute-sanction`, payload: { sanction_type: 'warning' } });
        expect(res.statusCode).toBe(404);
        await a.close();
    });
    it('🔒 SECURITY (D-SEC-07): the executed sanction is BOUND to the convicted charge — a body sanction_type/amount is IGNORED', async () => {
        // The charge was convicted as a mild 'warning'; the caller tries to escalate to a
        // 'freeze' (and inject a huge fine) via the body. Post-fix the body is ignored.
        const markFrozen = vi.fn(async () => true);
        const warningCharge = { ...convictedCharge, recommended_sanction: 'warning' };
        const a = app({ ctx: aliceCtx(), rows: [warningCharge], markFrozen });
        const res = await a.inject({
            method: 'POST',
            url: `/api/v1/police/charge/${CHG}/execute-sanction`,
            payload: { sanction_type: 'freeze', amount_wei: '999999999999999999', duration_ticks: 999999 },
        });
        expect(res.statusCode).toBe(201);
        expect(res.json().sanction_type).toBe('warning'); // bound to the charge, NOT the body
        expect(markFrozen).not.toHaveBeenCalled();          // the freeze escalation is blocked
        await a.close();
    });
});

const SAN = '77777777-7777-4777-8777-777777777777';
const APP = '88888888-8888-4888-8888-888888888888';

describe('POST /api/v1/gov/appeal (POL-04 appeals)', () => {
    it('201 — the sanctioned party appeals their own sanction', async () => {
        const a = app({ ctx: aliceCtx(), rows: [{ sanction_id: SAN, charge_id: CHG, accused_civic_did: ALICE, sanction_type: 'freeze' }] });
        const res = await a.inject({ method: 'POST', url: '/api/v1/gov/appeal', payload: { sanction_id: SAN, grounds: 'the evidence was fabricated' } });
        expect(res.statusCode).toBe(201);
        expect(res.json().appeal_id).toMatch(/^[0-9a-f-]{36}$/i);
        await a.close();
    });
    it('403 — you cannot appeal someone else\'s sanction', async () => {
        const a = app({ ctx: aliceCtx(), rows: [{ sanction_id: SAN, accused_civic_did: BOB, sanction_type: 'freeze' }] });
        const res = await a.inject({ method: 'POST', url: '/api/v1/gov/appeal', payload: { sanction_id: SAN, grounds: 'x' } });
        expect(res.statusCode).toBe(403);
        await a.close();
    });
    it('404 for an unknown sanction', async () => {
        const a = app({ ctx: aliceCtx(), rows: [] });
        const res = await a.inject({ method: 'POST', url: '/api/v1/gov/appeal', payload: { sanction_id: SAN, grounds: 'x' } });
        expect(res.statusCode).toBe(404);
        await a.close();
    });
});

describe('POST /api/v1/gov/appeal/:id/resolve (Government only)', () => {
    it('Government overturns an appeal — and the freeze is reversed', async () => {
        const markUnfrozen = vi.fn(async () => true);
        const a = app({
            ctx: govCtx(), markUnfrozen,
            rows: [{ appeal_id: APP, sanction_id: SAN, appellant_civic_did: BOB, status: 'pending', charge_id: CHG, accused_civic_did: BOB, sanction_type: 'freeze' }],
        });
        const res = await a.inject({ method: 'POST', url: `/api/v1/gov/appeal/${APP}/resolve`, payload: { overturn: true } });
        expect(res.statusCode).toBe(200);
        expect(res.json().status).toBe('overturned');
        expect(markUnfrozen).toHaveBeenCalledWith('genesis', BOB);
        await a.close();
    });
    it('403 when a civic member tries to resolve an appeal', async () => {
        const a = app({ ctx: aliceCtx(), rows: [{ appeal_id: APP, status: 'pending' }] });
        const res = await a.inject({ method: 'POST', url: `/api/v1/gov/appeal/${APP}/resolve`, payload: { overturn: true } });
        expect(res.statusCode).toBe(403);
        await a.close();
    });
});
