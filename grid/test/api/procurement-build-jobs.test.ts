/**
 * Build jobs over HTTP (operator 2026-12-01): a Nous takes a civic build job, says it is built,
 * and the Grid Builder Crew's signed verdict pays its debts first. Real routes, real
 * ProcurementStore, the fake build-job database, the real in-memory IOU ledger and registry.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import Fastify from 'fastify';
import { generateKeyPairSync, sign } from 'node:crypto';
import { AuditChain } from '../../src/audit/chain.js';
import { ParcelRegistry } from '../../src/civic/parcel-registry.js';
import { registerProcurementRoutes } from '../../src/api/routes/procurement.js';
import { _resetLedger, recordIou, allIous, outstandingFor } from '../../src/civic/credit-ledger.js';
import { inspectionMessage } from '../../src/civic/crew-inspector.js';
import { ProcurementStore } from '../../src/economy/procurement-store.js';
import { makeProcurementDb } from '../helpers/procurement-db.js';
import type { GridServices } from '../../src/api/server.js';
import type { DIDContext } from '../../src/api/preHandlers/types.js';
import '../../src/api/preHandlers/types.js';

const NOUS = 'did:civic:noesis:worker-a';
const CREDITOR = 'did:civic:noesis:creditor-b';
const HUMAN = 'did:civic:noesis:human:person-c';
const PARCEL = 'genesis:infrastructure:0001';
const N1 = '11111111-1111-4111-8111-111111111111';
const N2 = '22222222-2222-4222-8222-222222222222';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const PUB = publicKey.export({ format: 'der', type: 'spki' }).toString('base64');

function setup() {
    _resetLedger();
    const registry = new ParcelRegistry('genesis');
    registry.seedZone({ zoneId: 'infrastructure', count: 2, priceWei: 1, ring: 1 });
    const db = makeProcurementDb();
    db.seedParcel(PARCEL);
    db.accts.seedTreasury(1_000n);
    const app = Fastify({ logger: false });
    app.addHook('onRequest', async (req) => {
        const did = req.headers['x-test-did'];
        (req as never as { didContext: DIDContext | null }).didContext =
            typeof did === 'string' ? { did, tier: 'civic_member' } : null;
    });
    registerProcurementRoutes(app, {
        parcels: { registry, store: {} }, audit: new AuditChain(), pool: db.pool,
        gridName: 'genesis', currentTick: () => 9,
    } as unknown as GridServices);
    const post = (did: string | null, url: string, payload: Record<string, unknown> = {}) =>
        app.inject({ method: 'POST', url, payload, headers: did ? { 'x-test-did': did } : {} });
    return { registry, db, app, post };
}

function verdict(contractId: string, v: 'pass' | 'fail', note = 'checked', ts = Math.floor(Date.now() / 1000)) {
    const signature = sign(null, Buffer.from(inspectionMessage({ gridName: 'genesis', contractId, verdict: v, timestamp: ts, note })), privateKey).toString('base64');
    return { verdict: v, note, timestamp: ts, signature };
}

let h: ReturnType<typeof setup>;
beforeEach(async () => {
    process.env.GRID_CREW_INSPECTOR_PUBKEY = PUB;
    h = setup();
    await new ProcurementStore(h.db.pool).issueNotice({
        gridName: 'genesis', noticeId: N1, polisAuthorizationRef: 'law:1', title: 'Civic hall', spec: 's',
        budgetWei: 300n, zone: 'infrastructure', functionType: 'hall', deadlineTick: 99, currentTick: 1,
        parcelId: PARCEL, structureName: 'Ring hall',
    });
});
afterEach(() => { delete process.env.GRID_CREW_INSPECTOR_PUBKEY; });

async function takeAndBuild(): Promise<string> {
    const take = await h.post(NOUS, `/api/v1/procurement/notices/${N1}/take`);
    expect(take.statusCode).toBe(201);
    const id = take.json().contract_id as string;
    expect((await h.post(NOUS, `/api/v1/procurement/contracts/${id}/built`)).statusCode).toBe(200);
    return id;
}

describe('build jobs', () => {
    it('a human cannot take a job, and nobody can without signing in', async () => {
        expect((await h.post(HUMAN, `/api/v1/procurement/notices/${N1}/take`)).statusCode).toBe(403);
        expect((await h.post(null, `/api/v1/procurement/notices/${N1}/take`)).statusCode).toBe(403);
        expect(h.db.accts.treasuryOf()).toBe(1_000n);
    });

    it('a Nous holds one live job; a second take is refused', async () => {
        await new ProcurementStore(h.db.pool).issueNotice({
            gridName: 'genesis', noticeId: N2, polisAuthorizationRef: 'law:2', title: 'Hall 2', spec: 's',
            budgetWei: 100n, zone: 'infrastructure', functionType: 'hall', deadlineTick: 99, currentTick: 1,
            parcelId: 'genesis:infrastructure:0002', structureName: 'Hall 2',
        });
        h.db.seedParcel('genesis:infrastructure:0002');
        expect((await h.post(NOUS, `/api/v1/procurement/notices/${N1}/take`)).statusCode).toBe(201);
        expect((await h.post(NOUS, `/api/v1/procurement/notices/${N2}/take`)).json()).toEqual({ error: 'already_has_job' });
    });

    it('only the taker can say it is built', async () => {
        const id = (await h.post(NOUS, `/api/v1/procurement/notices/${N1}/take`)).json().contract_id;
        expect((await h.post(CREDITOR, `/api/v1/procurement/contracts/${id}/built`)).statusCode).toBe(403);
    });

    it('the crew pass pays the debt first, then the worker, and builds the hall', async () => {
        recordIou(CREDITOR, NOUS, 120, 'cowork:x', 2);
        const iou = allIous()[0]!;
        h.db.seedIou({ iou_id: iou.iou_id, creditor: CREDITOR, debtor: NOUS, amount: 120n, created_tick: 2 });
        const id = await takeAndBuild();
        const r = await h.post(null, `/api/v1/procurement/contracts/${id}/inspect`, verdict(id, 'pass'));
        expect(r.statusCode).toBe(200);
        expect(r.json()).toMatchObject({ verdict: 'pass', paid_to_debts_wei: '120', paid_to_worker_wei: '180' });
        expect(h.db.accts.balanceOf(CREDITOR)).toBe(120n);
        expect(h.db.accts.balanceOf(NOUS)).toBe(180n);
        expect(outstandingFor(NOUS)).toBe(0);                       // memory follows the database
        expect(h.registry.get(PARCEL)!.structure).toMatchObject({ name: 'Ring hall', type: 'venue', visibility: 'open' });
        expect(h.registry.get(PARCEL)!.ownerDid).toBeNull();        // the hall is the Polis's
    });

    it('part of a debt paid: memory lowers it to match the database', async () => {
        recordIou(CREDITOR, NOUS, 400, 'cowork:y', 2);
        const iou = allIous()[0]!;
        h.db.seedIou({ iou_id: iou.iou_id, creditor: CREDITOR, debtor: NOUS, amount: 400n, created_tick: 2 });
        const id = await takeAndBuild();
        const r = await h.post(null, `/api/v1/procurement/contracts/${id}/inspect`, verdict(id, 'pass'));
        expect(r.json()).toMatchObject({ paid_to_debts_wei: '300', paid_to_worker_wei: '0' });
        expect(outstandingFor(NOUS)).toBe(100);
        expect(h.db.ious.get(iou.iou_id)!.amount_wei).toBe(100n);
    });

    it('a fail sends it back to the worker and pays nothing', async () => {
        const id = await takeAndBuild();
        const r = await h.post(null, `/api/v1/procurement/contracts/${id}/inspect`, verdict(id, 'fail', 'door missing'));
        expect(r.json()).toMatchObject({ verdict: 'fail', paid_to_worker_wei: '0' });
        expect(h.db.contracts.get(id)!.status).toBe('active');
        expect(h.db.accts.balanceOf(NOUS)).toBe(0n);
    });

    it('a verdict that is unsigned, signed by someone else, altered or stale is refused', async () => {
        const id = await takeAndBuild();
        const good = verdict(id, 'pass');
        const other = generateKeyPairSync('ed25519').privateKey;
        const forged = { ...good, signature: sign(null, Buffer.from(inspectionMessage({ gridName: 'genesis', contractId: id, verdict: 'pass', timestamp: good.timestamp, note: good.note })), other).toString('base64') };
        expect((await h.post(null, `/api/v1/procurement/contracts/${id}/inspect`, { ...good, signature: undefined })).statusCode).toBe(401);
        expect((await h.post(null, `/api/v1/procurement/contracts/${id}/inspect`, forged)).statusCode).toBe(401);
        expect((await h.post(null, `/api/v1/procurement/contracts/${id}/inspect`, { ...good, note: 'changed' })).statusCode).toBe(401);
        const stale = verdict(id, 'pass', 'checked', Math.floor(Date.now() / 1000) - 3600);
        expect((await h.post(null, `/api/v1/procurement/contracts/${id}/inspect`, stale)).json()).toEqual({ error: 'stale_timestamp' });
        expect(h.db.accts.balanceOf(NOUS)).toBe(0n);
    });

    it('no crew key configured: nothing can be inspected or paid', async () => {
        const id = await takeAndBuild();
        delete process.env.GRID_CREW_INSPECTOR_PUBKEY;
        expect((await h.post(null, `/api/v1/procurement/contracts/${id}/inspect`, verdict(id, 'pass'))).statusCode).toBe(503);
    });

    it('a verdict on a job not yet built is refused', async () => {
        const id = (await h.post(NOUS, `/api/v1/procurement/notices/${N1}/take`)).json().contract_id;
        expect((await h.post(null, `/api/v1/procurement/contracts/${id}/inspect`, verdict(id, 'pass'))).statusCode).toBe(409);
    });

    it('the taker can give a job up: the escrow goes back and the job opens again', async () => {
        const id = await takeAndBuild();
        expect(h.db.accts.treasuryOf()).toBe(700n);
        expect((await h.post(CREDITOR, `/api/v1/procurement/contracts/${id}/release`)).statusCode).toBe(403);
        expect((await h.post(NOUS, `/api/v1/procurement/contracts/${id}/release`)).json()).toEqual({ ok: true, released: true });
        expect(h.db.accts.treasuryOf()).toBe(1_000n);
        expect(h.db.notices.get(N1)!.status).toBe('open');
        // and it can be taken again (one live job: the released one no longer counts)
        expect((await h.post(NOUS, `/api/v1/procurement/notices/${N1}/take`)).statusCode).toBe(201);
    });

    it('land that stopped being free civic land: the pass is refused before any money moves', async () => {
        const id = await takeAndBuild();
        expect(h.registry.buildForLaw(PARCEL, 'Something else', 1).ok).toBe(true);   // built some other way
        expect((await h.post(null, `/api/v1/procurement/contracts/${id}/inspect`, verdict(id, 'pass'))).json()).toEqual({ error: 'parcel_not_buildable' });
        expect(h.db.accts.balanceOf(NOUS)).toBe(0n);
        // the way out: the taker releases it, and since the land is not free, the job is cancelled
        await h.post(NOUS, `/api/v1/procurement/contracts/${id}/release`);
        expect(h.db.accts.treasuryOf()).toBe(1_000n);
        expect(h.db.notices.get(N1)!.status).toBe('cancelled');
    });

    it('a verdict signed before the work was last said to be built is refused', async () => {
        const id = await takeAndBuild();
        const old = verdict(id, 'fail', 'old', Math.floor(Date.now() / 1000) - 120);
        expect((await h.post(null, `/api/v1/procurement/contracts/${id}/inspect`, old)).json()).toEqual({ error: 'verdict_older_than_build' });
        expect(h.db.contracts.get(id)!.status).toBe('built');
    });

    it('memory copies the database even when memory was out of step', async () => {
        recordIou(CREDITOR, NOUS, 50, 'cowork:z', 2);
        const iou = allIous()[0]!;
        // the database holds 120 for this debt (memory says 50: a save that did not land)
        h.db.seedIou({ iou_id: iou.iou_id, creditor: CREDITOR, debtor: NOUS, amount: 400n, created_tick: 2 });
        const id = await takeAndBuild();
        expect((await h.post(null, `/api/v1/procurement/contracts/${id}/inspect`, verdict(id, 'pass'))).statusCode).toBe(200);
        expect(outstandingFor(NOUS)).toBe(100);           // 400 − 300, as the database now holds
    });
});

describe('a job past its deadline never holds its parcel', () => {
    it('released after the deadline: cancelled, not reopened; and a new law for the parcel is accepted', async () => {
        const id = (await h.post(NOUS, `/api/v1/procurement/notices/${N1}/take`)).json().contract_id;   // deadline 99, tick 9
        const store = new ProcurementStore(h.db.pool);
        await store.release({ gridName: 'genesis', contractId: id, takerDid: NOUS, reopen: true, currentTick: 150 });
        expect(h.db.notices.get(N1)!.status).toBe('cancelled');
        await store.issueNotice({ gridName: 'genesis', noticeId: N2, polisAuthorizationRef: 'law:2', title: 'Hall again', spec: 's', budgetWei: 100n, zone: 'infrastructure', functionType: 'hall', deadlineTick: 300, currentTick: 151, parcelId: PARCEL, structureName: 'Hall' });
        expect(h.db.notices.get(N2)!.status).toBe('open');
    });

    it('an open job nobody took by its deadline is closed when a new law names the parcel', async () => {
        const store = new ProcurementStore(h.db.pool);
        await store.issueNotice({ gridName: 'genesis', noticeId: N2, polisAuthorizationRef: 'law:2', title: 'Hall again', spec: 's', budgetWei: 100n, zone: 'infrastructure', functionType: 'hall', deadlineTick: 300, currentTick: 120, parcelId: PARCEL, structureName: 'Hall' });
        expect(h.db.notices.get(N1)!.status).toBe('cancelled');
        expect(h.db.notices.get(N2)!.status).toBe('open');
        // before the deadline the old job still holds the parcel
        await expect(store.issueNotice({ gridName: 'genesis', noticeId: '33333333-3333-4333-8333-333333333333', polisAuthorizationRef: 'law:3', title: 'x', spec: 's', budgetWei: 1n, zone: 'infrastructure', functionType: 'hall', deadlineTick: 400, currentTick: 130, parcelId: PARCEL, structureName: 'x' })).rejects.toThrow('parcel_has_job');
    });
});

describe('build jobs cannot be paid the Polis way', () => {
    it('a build job cannot be bid on, awarded, or settled outside the crew inspection', async () => {
        const store = new ProcurementStore(h.db.pool);
        await expect(store.placeBid({ gridName: 'genesis', bidId: 'b', noticeId: N1, bidderDid: NOUS, priceWei: 0n, artifactSpec: '{}', currentTick: 2 })).rejects.toThrow('build_job_use_take');
        await expect(store.award({ gridName: 'genesis', noticeId: N1, bidId: 'b', contractId: 'x', escrowId: 'y', currentTick: 2 })).rejects.toThrow('build_job_use_take');
        const id = (await h.post(NOUS, `/api/v1/procurement/notices/${N1}/take`)).json().contract_id;
        await expect(store.settleContract({ gridName: 'genesis', contractId: id, attestationRef: 'polis', currentTick: 3 })).rejects.toThrow('build_job_crew_only');
        expect(h.db.accts.balanceOf(NOUS)).toBe(0n);
    });
});

