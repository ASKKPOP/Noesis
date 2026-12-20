import Fastify from 'fastify';
import fc from 'fast-check';
import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { registerProcurementRoutes } from '../../src/api/routes/procurement.js';
import { makeProcurementDb, TEST_HALL_ITEMS } from '../helpers/procurement-db.js';
import type { GridServices } from '../../src/api/server.js';
import '../../src/api/preHandlers/types.js';
import { ProcurementStore } from '../../src/economy/procurement-store.js';
import { procurementNoticeHash } from '../../src/economy/procurement-cas.js';

const G = 'genesis';
const ME = 'did:civic:noesis:worker-a';
const OTHER = 'did:civic:noesis:worker-b';
const seed = Number(process.env.PBT_SEED ?? '1729');
const numRuns = Number(process.env.PBT_RUNS ?? '1000');
console.log(`[P-GRIDPROC-01/P-GRIDPROC-02] seed=${seed} cases=${numRuns}`);

it('P-CASSTANDING-01 / P-GRIDPROC-01/P-GRIDPROC-02: exact scoped notice, contract round, and immutable receipts through actual routes', async () => {
    const db = makeProcurementDb();
    const roleKey = (did:string) => JSON.stringify([G,did]);
    for(const did of [ME,OTHER]) db.members.set(roleKey(did),{existence_did:'did:noesis:nous:'+did.split(':').at(-1),status:'active',frozen:0});
    const invalidRoles = [
        {existence_did:'did:noesis:nous:worker-a',status:'active',frozen:1},
        {existence_did:'did:noesis:nous:worker-a',status:'revoked',frozen:0},
        {existence_did:'did:noesis:human:worker-a',status:'active',frozen:0},
        {existence_did:'did:noesis:robot:unknown',status:'active',frozen:0},
        null,
    ];

    const app = Fastify({ logger: false });
    let lifetime = 9;
    let buildable = true;
    app.addHook('onRequest', async req => {
        const did = req.headers['x-test-did'];
        req.didContext = typeof did === 'string' ? { did, tier: 'civic_member' } : null;
    });
    registerProcurementRoutes(app, { pool: db.pool, gridName: G, currentTick: () => 1, lifetimeTick: () => lifetime,
        parcels: { registry: { isOpenCivicParcel: () => buildable } } } as unknown as GridServices);
    const store = new ProcurementStore(db.pool);
    const request = (did: string | null, method: 'GET' | 'POST', url: string, payload?: object) => app.inject({
        method, url, ...(payload ? { payload } : {}), headers: did ? { 'x-test-did': did } : {},
    });
    const mine = `/api/v1/procurement/contracts/mine?procurement_cas=1`;
    try {
        await fc.assert(fc.asyncProperty(fc.record({ amount: fc.integer({ min: 1, max: 1000 }), revision: fc.nat(4),
            stale: fc.boolean(), wrong: fc.boolean(), take: fc.boolean(), expired: fc.boolean(), blockedParcel: fc.boolean(),
        }), async s => {
            db.notices.clear(); db.bids.clear(); db.contracts.clear(); db.escrow.clear(); db.receipts.clear(); db.lockedMembers.clear(); db.exiledPassports.clear(); db.lockedExiledPassports.clear();
            db.accts.seedTreasury(2000n);
            const id = randomUUID(); const key = randomUUID();
            lifetime = s.expired ? 11 : 10;
            buildable = !s.blockedParcel;
            await store.issueNotice({ gridName: G, noticeId: id, polisAuthorizationRef: `law:${id}`, title: 'Approved notice', spec: 'Public work',
                budgetWei: BigInt(s.amount), zone: 'infrastructure', functionType: 'hall', deadlineTick: 10, currentTick: 1,
                ...(s.take ? { parcelId: 'parcel', structureName: 'Hall' } : {}) });
            const noticePath = `/api/v1/procurement/notices/${id}`;
            const view = await request(ME, 'GET', `${noticePath}?procurement_cas=1`);
            expect(view.statusCode).toBe(200);
            const approved = view.json();
            expect(approved).toMatchObject({ procurement_cas_version: 1, civic_did: ME, lifetime_tick: lifetime, notice_sha256: procurementNoticeHash(db.notices.get(id)!) });
            expect((await request(null, 'GET', `${noticePath}?procurement_cas=1`)).statusCode).toBe(403);
            const expected = approved.notice_sha256;
            if (s.stale) db.notices.get(id)!.title = 'Changed';
            const payload = { procurement_cas_version: 1, operation_key: key, expected_notice_sha256: expected,
                ...(s.take ? {} : { price_wei: String(s.amount), artifact_spec: 'approved public artifact' }) };
            const route = `${noticePath}/${s.take ? 'take' : 'bids'}`;
            // P-GRIDPROC-03: the initial role read remains eligible, but a stale
            // membership must fail inside the actual transaction before any effect.
            if (!s.wrong && !s.stale && !s.expired && (!s.take || !s.blockedParcel)) {
                const invalid = invalidRoles[s.revision % invalidRoles.length];
                const prior = db.members.get(roleKey(ME))!;
                if (invalid) db.members.set(roleKey(ME),invalid); else db.members.delete(roleKey(ME));
                expect((await request(ME,'GET',`${noticePath}?procurement_cas=1`)).statusCode).toBe(403);
                expect((await request(ME,'POST',route,payload)).statusCode).toBe(403);
                db.members.set(roleKey(ME),prior);
                // P-CASSTANDING-01: the earlier eligible route read cannot authorize a now exiled passport.
                db.lockedExiledPassports.add(String(prior.existence_did));
                const exileDenial=await request(ME,'POST',route,payload);
                expect(exileDenial.json().error).toBe('procurement_role_changed');
                db.lockedExiledPassports.clear();
                db.lockedMembers.set(roleKey(ME),invalid);
                const denial = await request(ME,'POST',route,payload);
                expect(denial.statusCode).toBe(409);
                expect(denial.json().error).toBe('procurement_role_changed');
                expect(db.receipts.size).toBe(0);
                expect(db.accts.treasuryOf()).toBe(2000n);
                expect(db.bids.size).toBe(0);
                expect(db.contracts.size).toBe(0);
                db.lockedMembers.delete(roleKey(ME)); db.lockedExiledPassports.clear();
            }
            const response = await request(s.wrong ? null : ME, 'POST', route, payload);
            const allowed = !s.wrong && !s.stale && !s.expired && (!s.take || !s.blockedParcel);
            expect(response.statusCode === 201).toBe(allowed);
            expect(db.receipts.size).toBe(allowed ? 1 : 0);
            expect(db.accts.treasuryOf()).toBe(allowed && s.take ? 2000n - BigInt(s.amount) : 2000n);
            if (!allowed) return;
            const receipt = response.json().receipt;
            expect(receipt).toMatchObject({ action: s.take ? 'procurement_take' : 'procurement_bid', operation_key: key, target_id: id, civic_did: ME, notice_sha256: expected });
            const read = `${mine}&receipt_operation_key=${key}`;
            expect((await request(ME, 'GET', read)).json()).toEqual({ procurement_cas_version: 1, civic_did: ME, receipt });
            expect((await request(OTHER, 'GET', read)).json()).toEqual({ error: 'procurement_receipt_not_found' });
            expect((await request(ME, 'POST', route, payload)).statusCode).toBe(409);
            expect(db.receipts.size).toBe(1);
            if (!s.take) return;
            const contractId = receipt.contract_id as string;
            db.contracts.get(contractId)!.returned_count = s.revision;
            const contract = `/api/v1/procurement/contracts/${contractId}`;
            const designKey = randomUUID();
            const design = { procurement_cas_version: 1, operation_key: designKey, expected_design_sha256: null,
                expected_returned_count: s.revision, items: TEST_HALL_ITEMS };
            expect((await request(OTHER, 'POST', `${contract}/design`, design)).statusCode).toBe(409);
            expect((await request(ME, 'POST', `${contract}/design`, { ...design, expected_returned_count: s.revision + 1 })).statusCode).toBe(409);
            db.lockedMembers.set(roleKey(ME),invalidRoles[(s.revision+1)%invalidRoles.length]);
            expect((await request(ME,'POST',`${contract}/design`,design)).json()).toEqual({error:'procurement_role_changed'});
            db.lockedMembers.delete(roleKey(ME));
            db.lockedExiledPassports.add(String(db.members.get(roleKey(ME))!.existence_did));
            expect((await request(ME,'POST',`${contract}/design`,design)).json()).toEqual({error:'procurement_role_changed'});
            expect(db.receipts.size).toBe(1);
            expect(db.contracts.get(contractId)!.design_sha256).toBeNull();
            db.lockedMembers.delete(roleKey(ME)); db.lockedExiledPassports.clear();
            const designed = await request(ME, 'POST', `${contract}/design`, design);
            expect(designed.statusCode).toBe(200);
            const hash = designed.json().receipt.design_sha256;
            const built = { procurement_cas_version: 1, operation_key: randomUUID(), expected_design_sha256: hash, expected_returned_count: s.revision };
            expect((await request(ME, 'POST', `${contract}/built`, { ...built, operation_key: designKey })).statusCode).toBe(409);
            expect(db.contracts.get(contractId)!.status).toBe('active');
            expect((await request(ME, 'POST', `${contract}/built`, { ...built, expected_returned_count: s.revision + 1 })).statusCode).toBe(409);
            db.lockedMembers.set(roleKey(ME),invalidRoles[(s.revision+2)%invalidRoles.length]);
            expect((await request(ME,'POST',`${contract}/built`,built)).json()).toEqual({error:'procurement_role_changed'});
            db.lockedMembers.delete(roleKey(ME));
            db.lockedExiledPassports.add(String(db.members.get(roleKey(ME))!.existence_did));
            expect((await request(ME,'POST',`${contract}/built`,built)).json()).toEqual({error:'procurement_role_changed'});
            expect(db.receipts.size).toBe(2);
            expect(db.contracts.get(contractId)!.status).toBe('active');
            db.lockedMembers.delete(roleKey(ME)); db.lockedExiledPassports.clear();
            const done = await request(ME, 'POST', `${contract}/built`, built);
            expect(done.statusCode).toBe(200);
            expect(db.contracts.get(contractId)!.status).toBe('built');
            expect((await request(ME, 'GET', `${mine}&receipt_operation_key=${designKey}`)).json().receipt).toEqual(designed.json().receipt);
            expect((await request(ME, 'GET', `${mine}&receipt_operation_key=${built.operation_key}`)).json().receipt).toEqual(done.json().receipt);
            expect(db.receipts.size).toBe(3);
        }), { seed, numRuns, examples: [[{ amount: 1, revision: 0, stale: false, wrong: false, take: false, expired: false, blockedParcel: false }]] });
    } finally { await app.close(); }
});
