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
import { generateNodeKeyPair, signNodeSignature } from '../../src/crypto/suite.js';
import { ProcurementStore } from '../../src/economy/procurement-store.js';
import { makeProcurementDb } from '../helpers/procurement-db.js';
import { registerPortalInspectionRoutes } from '../../src/api/portal/inspections.js';
import { ephemeralPortalInspector } from '../../src/civic/portal-inspector-key.js';
import { crewInspectorKeys, checkInspection } from '../../src/civic/crew-inspector.js';
import type { GridServices } from '../../src/api/server.js';
import { createOperatorServices } from '../../src/operator-services/index.js';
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
    const operatorServices = createOperatorServices();
    registerProcurementRoutes(app, {
        parcels: { registry, store: {} }, audit: new AuditChain(), pool: db.pool,
        gridName: 'genesis', currentTick: () => 9, operatorServices,
    } as unknown as GridServices);
    const post = (did: string | null, url: string, payload: Record<string, unknown> = {}) =>
        app.inject({ method: 'POST', url, payload, headers: did ? { 'x-test-did': did } : {} });
    return { registry, db, app, post, operatorServices };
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
        const held = (await h.post(NOUS, `/api/v1/procurement/notices/${N1}/take`)).json().contract_id;
        // The refusal names the job it holds (P-MYJOB-03).
        expect((await h.post(NOUS, `/api/v1/procurement/notices/${N2}/take`)).json()).toEqual({ error: 'already_has_job', contract_id: held, notice_id: N1 });
    });

    it('a Nous that lost its contract id reads it from mine and finishes the job (the Sophia loop)', async () => {
        const get = (did: string | null) => h.app.inject({ method: 'GET', url: '/api/v1/procurement/contracts/mine', headers: did ? { 'x-test-did': did } : {} });
        expect((await get(HUMAN)).statusCode).toBe(403);
        expect((await get(null)).statusCode).toBe(403);
        expect((await get(NOUS)).json()).toEqual({ contracts: [], count: 0 });
        expect((await h.post(NOUS, `/api/v1/procurement/notices/${N1}/take`)).statusCode).toBe(201);
        // The id is forgotten; the default notice list no longer shows the awarded job.
        const mine = (await get(NOUS)).json();
        expect(mine.count).toBe(1);
        expect(mine.contracts[0]).toMatchObject({ notice_id: N1, title: 'Civic hall', parcel_id: PARCEL, status: 'active', award_wei: '300', paid_wei: null, built_at_s: null });
        expect((await get(CREDITOR)).json()).toEqual({ contracts: [], count: 0 });
        const id = mine.contracts[0].contract_id as string;
        expect((await h.post(NOUS, `/api/v1/procurement/contracts/${id}/built`)).statusCode).toBe(200);
        expect((await get(NOUS)).json().contracts[0]).toMatchObject({ contract_id: id, status: 'built' });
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

    it('a fail still pays the work done, fires the Nous from the job, and opens it for another Nous', async () => {
        const id = await takeAndBuild();
        const r = await h.post(null, `/api/v1/procurement/contracts/${id}/inspect`, verdict(id, 'fail', 'door missing'));
        // No rate on this job: the whole cap (300) is its pay for the work, pass or fail.
        expect(r.json()).toMatchObject({ verdict: 'fail', fired: true, paid_wei: '300', paid_to_worker_wei: '300' });
        expect(h.db.contracts.get(id)!.status).toBe('fired');
        expect(h.db.accts.balanceOf(NOUS)).toBe(300n);
        expect(h.registry.get(PARCEL)!.structure).toBeNull();
        expect((await h.post(NOUS, `/api/v1/procurement/notices/${N1}/take`)).json()).toEqual({ error: 'barred_after_firing' });
        expect((await h.post(CREDITOR, `/api/v1/procurement/notices/${N1}/take`)).statusCode).toBe(201);
        // the EAIS keeps the verdict
        const eais = await h.app.inject({ method: 'GET', url: '/api/v1/eais/records' });
        expect(eais.json().records).toEqual([expect.objectContaining({ contract_id: id, verdict: 'fail', inspection_note: 'door missing' })]);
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

    it('D-PQC-03: with the crew\'s ML-DSA key set, only a v2 verdict with both signatures pays', async () => {
        const pq = generateNodeKeyPair('inspector', 'ml-dsa-65');
        process.env.GRID_CREW_INSPECTOR_PQ_PUBKEY = pq.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
        try {
            const id = await takeAndBuild();
            const ts = Math.floor(Date.now() / 1000);
            const text = Buffer.from(inspectionMessage({ gridName: 'genesis', contractId: id, verdict: 'pass', timestamp: ts, note: 'checked' }, 'crew', 2));
            const signature = sign(null, text, privateKey).toString('base64');
            const signature_pq = signNodeSignature('inspector', pq.privateKey, text).toString('base64');
            const url = `/api/v1/procurement/contracts/${id}/inspect`;
            // the old v1 verdict, the classical half alone, a forged post-quantum half: refused
            expect((await h.post(null, url, verdict(id, 'pass'))).json()).toEqual({ error: 'pq_signature_required' });
            expect((await h.post(null, url, { verdict: 'pass', note: 'checked', timestamp: ts, signature })).statusCode).toBe(401);
            const forged = signNodeSignature('inspector', generateNodeKeyPair('inspector', 'ml-dsa-65').privateKey, text).toString('base64');
            expect((await h.post(null, url, { verdict: 'pass', note: 'checked', timestamp: ts, signature, signature_pq: forged })).json()).toEqual({ error: 'bad_signature' });
            expect(h.db.accts.balanceOf(NOUS)).toBe(0n);
            // both halves: paid, and both kept on the contract
            const ok = await h.post(null, url, { verdict: 'pass', note: 'checked', timestamp: ts, signature, signature_pq });
            expect(ok.statusCode).toBe(200);
            expect(h.db.contracts.get(id)!.inspection_sig_pq).toBe(signature_pq);
            expect(h.db.accts.balanceOf(NOUS)).toBe(300n);
        } finally {
            delete process.env.GRID_CREW_INSPECTOR_PQ_PUBKEY;
        }
    });

    it('D-PQC-03: a post-quantum half the Grid has no key for is refused, and a broken key stops the crew', async () => {
        const id = await takeAndBuild();
        const url = `/api/v1/procurement/contracts/${id}/inspect`;
        expect((await h.post(null, url, { ...verdict(id, 'pass'), signature_pq: 'AAAA' })).json()).toEqual({ error: 'pq_key_not_configured' });
        process.env.GRID_CREW_INSPECTOR_PQ_PUBKEY = 'not a key';
        try {
            expect((await h.post(null, url, verdict(id, 'pass'))).json()).toEqual({ error: 'crew_inspector_not_configured' });
        } finally {
            delete process.env.GRID_CREW_INSPECTOR_PQ_PUBKEY;
        }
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

    it('a taken job must be finished: there is no way to give it up', async () => {
        const id = await takeAndBuild();
        expect((await h.post(NOUS, `/api/v1/procurement/contracts/${id}/release`)).statusCode).toBe(404);
        expect(h.db.contracts.get(id)!.status).toBe('built');
    });

    it('land taken meanwhile: a pass still pays the working time and closes the job, with no hall', async () => {
        const id = await takeAndBuild();
        expect(h.registry.buildForLaw(PARCEL, 'Something else', 1).ok).toBe(true);   // built some other way
        const r = await h.post(null, `/api/v1/procurement/contracts/${id}/inspect`, verdict(id, 'pass'));
        expect(r.json()).toMatchObject({ verdict: 'pass', hall_built: false, paid_wei: '300' });
        expect(h.db.contracts.get(id)!.status).toBe('settled');
        expect(h.db.accts.balanceOf(NOUS)).toBe(300n);
        // and the Nous is free to take other work
        expect((await h.post(NOUS, `/api/v1/procurement/notices/${N1}/take`)).statusCode).toBe(409);
    });

    it('a job on land that is no longer free cannot be taken: no escrow is moved', async () => {
        expect(h.registry.buildForLaw(PARCEL, 'Something else', 1).ok).toBe(true);
        expect((await h.post(NOUS, `/api/v1/procurement/notices/${N1}/take`)).json()).toEqual({ error: 'parcel_not_buildable' });
        expect(h.db.accts.treasuryOf()).toBe(1_000n);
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

describe('D-SITE-03 P-NOTIF-04 — an important job said to be built tells the system users (inspection.requested)', () => {
    const notes = async () => {
        await new Promise((r) => setImmediate(r));
        return (await h.operatorServices.notifications.list('genesis', 'op:any', { limit: 50, unreadOnly: false, muted: new Set() })).items;
    };
    it('a routine job raises none; an important one raises exactly one naming its contract', async () => {
        await takeAndBuild();
        expect(await notes()).toEqual([]);
        const N3 = '33333333-3333-4333-8333-333333333333';
        h.db.seedParcel('genesis:infrastructure:0002');
        await new ProcurementStore(h.db.pool).issueNotice({
            gridName: 'genesis', noticeId: N3, polisAuthorizationRef: 'pps:plant', title: 'Power plant', spec: 's',
            budgetWei: 300n, zone: 'infrastructure', functionType: 'power_plant', deadlineTick: 99, currentTick: 1,
            parcelId: 'genesis:infrastructure:0002', structureName: 'Plant',
        });
        expect(h.db.notices.get(N3)!.importance).toBe('important');
        // One live job per Nous: another Nous takes the important one.
        const other = 'did:civic:noesis:worker-d';
        const id = (await h.post(other, `/api/v1/procurement/notices/${N3}/take`)).json().contract_id as string;
        expect((await h.post(other, `/api/v1/procurement/contracts/${id}/built`)).statusCode).toBe(200);
        const got = await notes();
        expect(got.map((n) => n.kind)).toEqual(['inspection.requested']);
        expect(got[0]!.body).toContain(id.slice(0, 8));
    });
});

describe('a job past its deadline never holds its parcel', () => {
    it('an open job nobody took by its deadline is closed when a new law names the parcel', async () => {
        const store = new ProcurementStore(h.db.pool);
        await store.issueNotice({ gridName: 'genesis', noticeId: N2, polisAuthorizationRef: 'law:2', title: 'Hall again', spec: 's', budgetWei: 100n, zone: 'infrastructure', functionType: 'hall', deadlineTick: 300, currentTick: 120, parcelId: PARCEL, structureName: 'Hall' });
        expect(h.db.notices.get(N1)!.status).toBe('cancelled');
        expect(h.db.notices.get(N2)!.status).toBe('open');
        // before the deadline the old job still holds the parcel
        await expect(store.issueNotice({ gridName: 'genesis', noticeId: '33333333-3333-4333-8333-333333333333', polisAuthorizationRef: 'law:3', title: 'x', spec: 's', budgetWei: 1n, zone: 'infrastructure', functionType: 'hall', deadlineTick: 400, currentTick: 130, parcelId: PARCEL, structureName: 'x' })).rejects.toThrow('parcel_has_job');
    });
});

describe('the notices feed says which notices are build jobs (P-ECON-06)', () => {
    it('a build job carries its parcel_id; an ordinary request for proposals carries null', async () => {
        const store = new ProcurementStore(h.db.pool);
        await store.issueNotice({ gridName: 'genesis', noticeId: N2, polisAuthorizationRef: 'law:rfp', title: 'Solar array', spec: 's', budgetWei: 50n, zone: 'infrastructure', functionType: 'energy', deadlineTick: 200, currentTick: 1 });
        const res = await h.app.inject({ method: 'GET', url: '/api/v1/procurement/notices' });
        expect(res.statusCode).toBe(200);
        const byId = Object.fromEntries((res.json().notices as { notice_id: string; parcel_id: unknown }[]).map((n) => [n.notice_id, n.parcel_id]));
        expect(byId).toEqual({ [N1]: PARCEL, [N2]: null });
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

describe('D-MONEY-12: important jobs are judged by the Portal administrator (the Portal holds the key)', () => {
    const N3 = '33333333-3333-4333-8333-333333333333';
    const PLANT = 'genesis:infrastructure:0002';
    const ADMIN = 'did:noesis:human:admin-1';
    const LOW = 'did:noesis:human:operator-3';
    let pm: { app: ReturnType<typeof Fastify>; inspector: ReturnType<typeof ephemeralPortalInspector> };
    beforeEach(() => {
        process.env.GRID_PORTAL_MANAGER_ENABLED = 'true';
        const inspector = ephemeralPortalInspector();
        const app = Fastify({ logger: false });
        app.addHook('onRequest', async (req) => {
            const op = req.headers['x-test-operator'];
            (req as never as { didContext: DIDContext | null }).didContext =
                typeof op === 'string' ? { did: op, tier: 'human_visitor', operatorDid: op } as DIDContext : null;
        });
        const services = {
            parcels: { registry: h.registry, store: {} }, audit: new AuditChain(), pool: h.db.pool,
            gridName: 'genesis', currentTick: () => 9, portalInspector: inspector,
            operatorAllowlist: new Map([[ADMIN, { operatorId: 'op:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', tier: 5 }], [LOW, { operatorId: 'op:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', tier: 3 }]]),
        } as unknown as GridServices;
        registerPortalInspectionRoutes(app, services);
        pm = { app, inspector };
    });
    afterEach(() => { delete process.env.GRID_PORTAL_MANAGER_ENABLED; });
    const decide = (who: string | null, id: string, verdict: string, note = 'checked the plant') =>
        pm.app.inject({ method: 'POST', url: `/api/v1/portal-manager/inspections/${id}`, payload: { verdict, note }, headers: who ? { 'x-test-operator': who } : {} });
    async function importantJob(): Promise<string> {
        h.db.seedParcel(PLANT);
        await new ProcurementStore(h.db.pool).issueNotice({
            gridName: 'genesis', noticeId: N3, polisAuthorizationRef: 'pps:plant', title: 'Power plant', spec: 's',
            budgetWei: 300n, zone: 'infrastructure', functionType: 'power_plant', deadlineTick: 99, currentTick: 1,
            parcelId: PLANT, structureName: 'Plant',
        });
        expect(h.db.notices.get(N3)!.importance).toBe('important');
        const id = (await h.post(NOUS, `/api/v1/procurement/notices/${N3}/take`)).json().contract_id;
        await h.post(NOUS, `/api/v1/procurement/contracts/${id}/built`);
        return id;
    }

    it('the crew cannot judge an important job: its signed verdict is refused and nothing moves', async () => {
        const id = await importantJob();
        expect((await h.post(null, `/api/v1/procurement/contracts/${id}/inspect`, verdict(id, 'pass'))).json()).toEqual({ error: 'needs_portal_inspector' });
        expect(h.db.contracts.get(id)!.status).toBe('built');
        expect(h.db.accts.balanceOf(NOUS)).toBe(0n);
    });

    it('nobody but a tier-5 administrator can decide: no session, a non-operator, a tier-3 operator are refused', async () => {
        const id = await importantJob();
        expect((await decide(null, id, 'pass')).statusCode).toBe(403);
        expect((await decide('did:noesis:human:stranger', id, 'pass')).json()).toEqual({ error: 'not_operator' });
        expect((await decide(LOW, id, 'pass')).json()).toEqual({ error: 'not_operator' });
        expect(h.db.contracts.get(id)!.status).toBe('built');
        expect(h.db.accts.balanceOf(NOUS)).toBe(0n);
    });

    it('the administrator decides, the Portal signs: paid, recorded with who decided, and the signature checks out', async () => {
        const id = await importantJob();
        const list = await pm.app.inject({ method: 'GET', url: '/api/v1/portal-manager/inspections', headers: { 'x-test-operator': ADMIN } });
        expect(list.json().jobs).toEqual([expect.objectContaining({ contract_id: id, important_reason: 'energy_safety' })]);
        const r = await decide(ADMIN, id, 'pass');
        expect(r.json()).toMatchObject({ verdict: 'pass', paid_wei: '300' });
        const c = h.db.contracts.get(id)!;
        expect(c.verdict_by).toBe('portal');
        expect(c.inspector_ref).toBe('portal:op:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
        // anyone can check the stored signatures with the published keys (D-PQC-03: both, v2 text)
        const published = (await pm.app.inject({ method: 'GET', url: '/api/v1/portal/inspector-key' })).json() as Record<string, unknown>;
        expect(published).toMatchObject({ algorithm: 'Ed25519', algorithm_pq: 'ML-DSA-65', signed_text_first_line: 'noesis-portal-inspection-v2', both_required: true });
        const key = crewInspectorKeys(String(published.public_key), String(published.public_key_pq))!;
        const stored = { gridName: 'genesis', contractId: id, verdict: 'pass' as const, timestamp: Number(c.inspection_ts), note: String(c.inspection_note) };
        const sigs = { signature: String(c.inspection_sig), signaturePq: String(c.inspection_sig_pq) };
        expect(checkInspection(key, stored, sigs, stored.timestamp, 'portal')).toEqual({ ok: true, version: 2 });
        // neither half alone is a verdict, and it is not a crew-text signature
        expect(checkInspection(key, stored, { signature: sigs.signature }, stored.timestamp, 'portal').ok).toBe(false);
        expect(checkInspection(key, stored, sigs, stored.timestamp, 'crew').ok).toBe(false);
        expect(h.db.accts.balanceOf(NOUS)).toBe(300n);
    });

    it('the Portal cannot judge a routine job, and a note is required', async () => {
        const id = await takeAndBuild();
        expect((await decide(ADMIN, id, 'pass', '')).json()).toEqual({ error: 'invalid_note' });
        expect((await decide(ADMIN, id, 'pass')).json()).toEqual({ error: 'routine_job_crew_inspects' });
        expect(h.db.contracts.get(id)!.status).toBe('built');
    });

    it('the public key is published and the private key is never in any answer', async () => {
        const res = await pm.app.inject({ method: 'GET', url: '/api/v1/portal/inspector-key' });
        expect(res.json().public_key).toBe(pm.inspector.publicKeyB64);
        expect(res.body).not.toMatch(/PRIVATE|"d":/);
    });
});
