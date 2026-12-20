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
import { makePoliceDb, type PoliceDb } from '../helpers/police-db.js';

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
/** D-POL-01: an app over the fake Police database, so officers, investigations and charges are real rows. */
function dbApp(db: PoliceDb, ctx: DIDContext | null, opts: { markFrozen?: ReturnType<typeof vi.fn>; civic?: Record<string, { status: string; frozen?: boolean }> } = {}): FastifyInstance {
    const civicDidStore = {
        markFrozen: opts.markFrozen ?? vi.fn(async () => true),
        markUnfrozen: vi.fn(async () => true),
        get: vi.fn(async (_g: string, did: string) => {
            const c = opts.civic?.[did];
            return c ? { civicDid: did, status: c.status, frozen: c.frozen ?? false } : null;
        }),
    };
    const services = { gridName: 'genesis', currentTick: () => 5, pool: db.pool, audit: new AuditChain(), civicDidStore } as unknown as GridServices;
    const a = Fastify({ logger: false });
    a.addHook('onRequest', async (req) => { req.didContext = ctx ?? undefined; });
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

describe('POST /api/v1/police/complaint/:id/investigate (POL-02, officer only — D-POL-01)', () => {
    const CID = '22222222-2222-4222-8222-222222222222';
    const officerDb = () => { const db = makePoliceDb(); db.seedOfficer(ALICE); return db; };
    it('201 — an officer opens an investigation on a filed complaint', async () => {
        const db = officerDb(); db.seedComplaint({ complaint_id: CID, accused: BOB });
        const a = dbApp(db, aliceCtx());
        const res = await a.inject({ method: 'POST', url: `/api/v1/police/complaint/${CID}/investigate` });
        expect(res.statusCode).toBe(201);
        expect(res.json().investigation_id).toMatch(/^[0-9a-f-]{36}$/i);
        expect(db.complaints.get(CID)?.status).toBe('investigating');
        await a.close();
    });
    it('🔒 403 police_officer_required — a citizen who is not an officer cannot open an investigation', async () => {
        const db = makePoliceDb(); db.seedComplaint({ complaint_id: CID, accused: BOB });
        const a = dbApp(db, aliceCtx());
        const res = await a.inject({ method: 'POST', url: `/api/v1/police/complaint/${CID}/investigate` });
        expect(res.statusCode).toBe(403);
        expect(res.json().error).toBe('police_officer_required');
        expect(db.investigations.size).toBe(0);
        await a.close();
    });
    it('404 for an unknown complaint', async () => {
        const a = dbApp(officerDb(), aliceCtx());
        const res = await a.inject({ method: 'POST', url: `/api/v1/police/complaint/${CID}/investigate` });
        expect(res.statusCode).toBe(404);
        await a.close();
    });
    it('409 when the complaint is not in filed status', async () => {
        const db = officerDb(); db.seedComplaint({ complaint_id: CID, accused: BOB, status: 'investigating' });
        const a = dbApp(db, aliceCtx());
        const res = await a.inject({ method: 'POST', url: `/api/v1/police/complaint/${CID}/investigate` });
        expect(res.statusCode).toBe(409);
        await a.close();
    });
    it('🔒 P-POLICE-08: N concurrent investigate calls on the same complaint yield exactly one 201 and N-1 409s', async () => {
        const db = officerDb(); db.seedComplaint({ complaint_id: CID, accused: BOB });
        const a = dbApp(db, aliceCtx());
        const N = 5;
        const settled = await Promise.allSettled(
            Array.from({ length: N }, () => a.inject({ method: 'POST', url: `/api/v1/police/complaint/${CID}/investigate` })),
        );
        const responses = settled.map((r) => {
            expect(r.status).toBe('fulfilled');
            return (r as PromiseFulfilledResult<Awaited<ReturnType<FastifyInstance['inject']>>>).value;
        });
        const ok = responses.filter((r) => r.statusCode === 201);
        const conflicts = responses.filter((r) => r.statusCode === 409);
        expect(ok).toHaveLength(1);
        expect(conflicts).toHaveLength(N - 1);
        for (const r of conflicts) expect(r.json().error).toBe('complaint_not_open');
        expect(db.investigations.size).toBe(1);
        expect(db.complaints.get(CID)?.status).toBe('investigating');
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

describe('POST /api/v1/police/charge (POL-03, officer only — D-POL-01)', () => {
    const CID = '22222222-2222-4222-8222-222222222222';
    const body = (accused = BOB, inv = INV) => ({ investigation_id: inv, accused_civic_did: accused, alleged_law_id: LAW, recommended_sanction: 'freeze', evidence_event_ids: ['e1'] });
    const ready = () => {
        const db = makePoliceDb(); db.seedOfficer(ALICE);
        db.seedComplaint({ complaint_id: CID, accused: BOB, status: 'investigating' });
        db.seedInvestigation({ investigation_id: INV, source_type: 'complaint', source_ref: CID });
        return db;
    };
    it('201 — an officer files charges on an open investigation of the same accused', async () => {
        const db = ready();
        const a = dbApp(db, aliceCtx());
        const res = await a.inject({ method: 'POST', url: '/api/v1/police/charge', payload: body() });
        expect(res.statusCode).toBe(201);
        expect(res.json().charge_id).toMatch(/^[0-9a-f-]{36}$/i);
        expect(db.charges.size).toBe(1);
        await a.close();
    });
    it('🔒 403 police_officer_required — a citizen who is not an officer cannot file charges', async () => {
        const db = ready(); db.officers.clear();
        const a = dbApp(db, aliceCtx());
        const res = await a.inject({ method: 'POST', url: '/api/v1/police/charge', payload: body() });
        expect(res.statusCode).toBe(403);
        expect(res.json().error).toBe('police_officer_required');
        expect(db.charges.size).toBe(0);
        await a.close();
    });
    it('401 without a Civic-DID', async () => {
        const a = dbApp(ready(), null);
        const res = await a.inject({ method: 'POST', url: '/api/v1/police/charge', payload: body() });
        expect(res.statusCode).toBe(401);
        await a.close();
    });
    it('🔒 404 unknown_investigation — a charge must cite a real investigation', async () => {
        const a = dbApp(ready(), aliceCtx());
        const res = await a.inject({ method: 'POST', url: '/api/v1/police/charge', payload: body(BOB, '99999999-9999-4999-8999-999999999999') });
        expect(res.statusCode).toBe(404);
        expect(res.json().error).toBe('unknown_investigation');
        await a.close();
    });
    it('🔒 409 accused_not_in_investigation — a charge cannot name someone the investigation is not about', async () => {
        const db = ready();
        const a = dbApp(db, aliceCtx());
        const res = await a.inject({ method: 'POST', url: '/api/v1/police/charge', payload: body('did:civic:noesis:carol') });
        expect(res.statusCode).toBe(409);
        expect(res.json().error).toBe('accused_not_in_investigation');
        expect(db.charges.size).toBe(0);
        await a.close();
    });
    it('🔒 409 investigation_not_open — a closed investigation cannot be charged on', async () => {
        const db = ready(); db.investigations.get(INV)!.status = 'closed';
        const a = dbApp(db, aliceCtx());
        const res = await a.inject({ method: 'POST', url: '/api/v1/police/charge', payload: body() });
        expect(res.statusCode).toBe(409);
        expect(res.json().error).toBe('investigation_not_open');
        await a.close();
    });
    it('400 on an invalid recommended_sanction', async () => {
        const a = dbApp(ready(), aliceCtx());
        const res = await a.inject({ method: 'POST', url: '/api/v1/police/charge', payload: { ...body(), recommended_sanction: 'execute' } });
        expect(res.statusCode).toBe(400);
        await a.close();
    });
    it('🔒 P-POLICE-07: N concurrent POST /api/v1/police/charge on the same investigation yield exactly one 201 and N-1 409s (no double jeopardy)', async () => {
        const db = ready();
        const a = dbApp(db, aliceCtx());
        const N = 5;
        const settled = await Promise.allSettled(
            Array.from({ length: N }, () => a.inject({ method: 'POST', url: '/api/v1/police/charge', payload: body() })),
        );
        const responses = settled.map((r) => {
            expect(r.status).toBe('fulfilled');
            return (r as PromiseFulfilledResult<Awaited<ReturnType<FastifyInstance['inject']>>>).value;
        });
        const ok = responses.filter((r) => r.statusCode === 201);
        const conflicts = responses.filter((r) => r.statusCode === 409);
        expect(ok).toHaveLength(1);
        expect(conflicts).toHaveLength(N - 1);
        for (const r of conflicts) expect(r.json().error).toBe('investigation_not_open');
        expect(db.charges.size).toBe(1);
        expect(db.investigations.get(INV)?.status).toBe('closed');
        expect(db.complaints.get(CID)?.status).toBe('charged');
        await a.close();
    });
});

describe('POST /api/v1/police/charge/:id/execute-sanction (POL-04, officer only — D-POL-01)', () => {
    const seeded = (sanction = 'freeze', status = 'convicted') => {
        const db = makePoliceDb(); db.seedOfficer(ALICE);
        db.seedCharge({ charge_id: CHG, accused: BOB, sanction, status });
        return db;
    };
    it('🔒 403 no_conviction — a sanction CANNOT be executed without a Government conviction', async () => {
        const a = dbApp(seeded('freeze', 'filed'), aliceCtx());
        const res = await a.inject({ method: 'POST', url: `/api/v1/police/charge/${CHG}/execute-sanction`, payload: { sanction_type: 'freeze' } });
        expect(res.statusCode).toBe(403);
        expect(res.json().error).toBe('no_conviction');
        await a.close();
    });
    it('201 executing a freeze on a convicted charge — and the accused DID is frozen', async () => {
        const markFrozen = vi.fn(async () => true);
        const db = seeded(); db.seedCitizen(BOB);
        const a = dbApp(db, aliceCtx(), { markFrozen });
        const res = await a.inject({ method: 'POST', url: `/api/v1/police/charge/${CHG}/execute-sanction`, payload: { sanction_type: 'freeze', duration_ticks: 1000 } });
        expect(res.statusCode).toBe(201);
        expect(res.json().sanction_type).toBe('freeze');
        expect(db.citizens.get(BOB)).toMatchObject({frozen:true,last_seen_tick:5});
        expect(markFrozen).not.toHaveBeenCalled(); // the material effect commits with the charge
        expect(db.charges.get(CHG)?.status).toBe('executed');
        await a.close();
    });
    it('🔒 403 police_officer_required — a citizen who is not an officer cannot execute a sanction', async () => {
        const markFrozen = vi.fn(async () => true);
        const db = seeded(); db.officers.clear();
        const a = dbApp(db, aliceCtx(), { markFrozen });
        const res = await a.inject({ method: 'POST', url: `/api/v1/police/charge/${CHG}/execute-sanction` });
        expect(res.statusCode).toBe(403);
        expect(res.json().error).toBe('police_officer_required');
        expect(markFrozen).not.toHaveBeenCalled();
        expect(db.sanctions.size).toBe(0);
        await a.close();
    });
    it('🔒 P-POLICE-04: two executions at once — exactly one sanction, the other 409', async () => {
        const db = seeded();
        const a = dbApp(db, aliceCtx());
        const [r1, r2] = await Promise.all([
            a.inject({ method: 'POST', url: `/api/v1/police/charge/${CHG}/execute-sanction` }),
            a.inject({ method: 'POST', url: `/api/v1/police/charge/${CHG}/execute-sanction` }),
        ]);
        expect([r1.statusCode, r2.statusCode].sort()).toEqual([201, 409]);
        expect(db.sanctions.size).toBe(1);
        await a.close();
    });
    it('404 for an unknown charge', async () => {
        const db = makePoliceDb(); db.seedOfficer(ALICE);
        const a = dbApp(db, aliceCtx());
        const res = await a.inject({ method: 'POST', url: `/api/v1/police/charge/${CHG}/execute-sanction`, payload: { sanction_type: 'warning' } });
        expect(res.statusCode).toBe(404);
        await a.close();
    });
    it('🔒 SECURITY (D-SEC-07): the executed sanction is BOUND to the convicted charge — a body sanction_type/amount is IGNORED', async () => {
        // The charge was convicted as a mild 'warning'; the officer tries to escalate to a
        // 'freeze' (and inject a huge fine) via the body. The body is ignored.
        const markFrozen = vi.fn(async () => true);
        const a = dbApp(seeded('warning'), aliceCtx(), { markFrozen });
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

describe('D-POL-02/03: the Government-session routes are gone', () => {
    it('appoint, remove, convict and resolve-appeal answer 404 for anyone, even a Government session', async () => {
        const db = makePoliceDb(); db.seedLaw(LAW); db.seedOfficer(ALICE);
        db.seedCharge({ charge_id: CHG, accused: BOB, sanction: 'freeze', status: 'filed' });
        for (const ctx of [govCtx(), aliceCtx()]) {
            const a = dbApp(db, ctx);
            for (const [url, payload] of [
                ['/api/v1/police/officers', { officer_civic_did: BOB, law_id: LAW }],
                [`/api/v1/police/officers/${ALICE}/remove`, { law_id: LAW }],
                [`/api/v1/police/charge/${CHG}/convict`, { convicted: true, gov_session_id: LAW }],
                [`/api/v1/gov/appeal/${APP}/resolve`, { overturn: true }],
            ] as const) {
                const res = await a.inject({ method: 'POST', url, payload });
                expect(res.statusCode, url).toBe(404);
            }
            await a.close();
        }
        expect(db.charges.get(CHG)?.status).toBe('filed');
        expect(db.officers.get(`genesis|${ALICE}`)?.status).toBe('active');
    });
});
