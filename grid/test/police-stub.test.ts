/**
 * POST /api/v1/police/investigate — a Police officer opens an investigation into a marketplace
 * dispute (Phase 44 D-44-05 stub, made real by D-POL-01 on 2026-12-04).
 *
 * Verifies:
 *  - 401 without a Civic-DID; 403 for a citizen who is not an active officer
 *  - 400 for an invalid source (wrong source_type, missing or non-UUID source_ref)
 *  - 404 for an unknown dispute; 409 for a dispute no longer pending_police
 *  - 201: an OPEN investigation row and police.investigation_opened (dispute_id set)
 */
import { describe, it, expect } from 'vitest';
import Fastify from 'fastify';
import { AuditChain } from '../src/audit/chain.js';
import { registerMarketRoutes } from '../src/api/routes/market.js';
import type { GridServices } from '../src/api/server.js';
import type { DIDContext } from '../src/api/preHandlers/types.js';
import { makePoliceDb, type PoliceDb } from './helpers/police-db.js';
import '../src/api/preHandlers/types.js';

const ALICE_DID = 'did:civic:noesis:alice';
const DISPUTE = '44444444-4444-4444-8444-444444444444';
const aliceCtx = (): DIDContext => ({ did: ALICE_DID, tier: 'civic_member' });

async function build(db: PoliceDb, ctx: DIDContext | null, audit = new AuditChain()) {
    const app = Fastify({ logger: false });
    app.addHook('onRequest', async (req) => { req.didContext = ctx ?? undefined; });
    await registerMarketRoutes(app, {
        audit, gridName: 'genesis', currentTick: () => 200, pool: db.pool,
        businessDidStore: { listByCivicDid: async () => [] } as unknown as import('../src/civic-registry/business-did-store.js').BusinessDidStore,
    } as GridServices);
    await app.ready();
    return app;
}
const officerDb = () => {
    const db = makePoliceDb(); db.seedOfficer(ALICE_DID);
    db.seedDispute({ dispute_id: DISPUTE, buyer: 'did:civic:noesis:bob', seller: 'did:civic:noesis:carol', complainant_hash: 'a'.repeat(64) });
    return db;
};
const post = (payload: unknown) => ({ method: 'POST' as const, url: '/api/v1/police/investigate', payload: payload as Record<string, unknown> });

describe('POST /api/v1/police/investigate — officer only (D-POL-01)', () => {
    it('401 without a Civic-DID', async () => {
        const app = await build(officerDb(), null);
        expect((await app.inject(post({ source_type: 'marketplace_dispute', source_ref: DISPUTE }))).statusCode).toBe(401);
        await app.close();
    });
    it('🔒 403 police_officer_required for a citizen who is not an officer', async () => {
        const db = officerDb(); db.officers.clear();
        const app = await build(db, aliceCtx());
        const res = await app.inject(post({ source_type: 'marketplace_dispute', source_ref: DISPUTE }));
        expect(res.statusCode).toBe(403);
        expect(res.json().error).toBe('police_officer_required');
        expect(db.investigations.size).toBe(0);
        await app.close();
    });
    it('400 invalid_source for a source_type other than marketplace_dispute, a non-UUID or a missing source_ref', async () => {
        const app = await build(officerDb(), aliceCtx());
        for (const body of [{ source_type: 'something_else', source_ref: DISPUTE }, { source_type: 'marketplace_dispute', source_ref: 'not-a-uuid' }, { source_type: 'marketplace_dispute' }]) {
            const res = await app.inject(post(body));
            expect(res.statusCode).toBe(400);
            expect(res.json()).toMatchObject({ error: 'invalid_source' });
        }
        await app.close();
    });
    it('404 unknown_dispute; 409 dispute_not_pending', async () => {
        const db = officerDb();
        const app = await build(db, aliceCtx());
        expect((await app.inject(post({ source_type: 'marketplace_dispute', source_ref: '55555555-5555-4555-8555-555555555555' }))).statusCode).toBe(404);
        db.disputes.get(DISPUTE)!.dispute_status = 'resolved';
        const res = await app.inject(post({ source_type: 'marketplace_dispute', source_ref: DISPUTE }));
        expect(res.statusCode).toBe(409);
        expect(res.json().error).toBe('dispute_not_pending');
        await app.close();
    });
    it('201 — an open investigation of the dispute, and police.investigation_opened', async () => {
        const db = officerDb(); const audit = new AuditChain();
        const app = await build(db, aliceCtx(), audit);
        const res = await app.inject(post({ source_type: 'marketplace_dispute', source_ref: DISPUTE }));
        expect(res.statusCode).toBe(201);
        const id = res.json().investigation_id as string;
        expect(db.investigations.get(id)).toMatchObject({ source_type: 'marketplace_dispute', source_ref: DISPUTE, status: 'open' });
        const ev = audit.query({ eventType: 'police.investigation_opened' });
        expect(ev).toHaveLength(1);
        expect(ev[0].payload).toMatchObject({ dispute_id: DISPUTE, complaint_id: null, investigation_id: id });
        await app.close();
    });
});
