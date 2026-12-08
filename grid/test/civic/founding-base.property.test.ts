/**
 * P-DEBTWORK-07 — the founding base (operator 2026-12-01: "make base", "Founding grant").
 * The Genesis founding law opens 8 free civic parcels beside the hub, never a crew room, and
 * funds the treasury ONCE with exactly the total wage of a build job on each. However often the
 * Grid boots, the grant is made once; and the base jobs are paid like any other job (debts first).
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { ParcelRegistry } from '../../src/civic/parcel-registry.js';
import {
    GENESIS_BASE, GENESIS_FOUNDING_GRANT_WEI, genesisBaseParcelIds, genesisBaseParcels, crewParcelOf,
} from '../../src/civic/founding-law.js';
import { ProcurementStore } from '../../src/economy/procurement-store.js';
import { AuditChain } from '../../src/audit/chain.js';
import { makeProcurementDb, sendTestDesign } from '../helpers/procurement-db.js';

const SEED = Number(process.env.FC_SEED ?? Date.now() % 2 ** 31);
const RUNS = Number(process.env.FC_RUNS ?? 1_000);
const NOUS = 'did:civic:noesis:base-worker';

function seeded(): ParcelRegistry {
    const r = new ParcelRegistry('genesis');
    r.seedZone({ zoneId: 'government_quarter', count: 1, priceWei: 900, ring: 0 });
    return r;
}

const jobsFor = (ids: string[]) => ids.map((id, i) => ({
    noticeId: `0000000${i}-0000-4000-8000-000000000000`, parcelId: id, structureName: `Base hall ${i + 1}`,
    title: `Build base hall ${i + 1}`, spec: 's', wageWei: GENESIS_BASE.wageWei, rateWeiPerHour: GENESIS_BASE.rateWeiPerHour,
}));

describe('P-DEBTWORK-07 founding base', () => {
    it('8 base parcels beside the hub: civic, free, never a crew room; 1,600 wei = 8 × 200', () => {
        const ids = genesisBaseParcelIds('genesis');
        expect(ids).toEqual(Array.from({ length: 8 }, (_, i) => `genesis:government_quarter:${String(i + 2).padStart(4, '0')}`));
        for (const id of ids) expect(crewParcelOf(id)).toBeNull();
        expect(GENESIS_FOUNDING_GRANT_WEI).toBe(1_600n);
        const r = seeded();
        for (const p of genesisBaseParcels('genesis', new Map(r.list().map((x) => [x.id, x])))) r.upsert(p);
        for (const id of ids) expect(r.isOpenCivicParcel(id)).toBe(true);
        // opening again adds nothing; another Grid gets no base
        expect(genesisBaseParcels('genesis', new Map(r.list().map((x) => [x.id, x])))).toEqual([]);
        expect(genesisBaseParcelIds('commerce')).toEqual([]);
        expect(genesisBaseParcels('commerce', new Map(r.list().map((x) => [x.id, x])))).toEqual([]);
    });

    it(`the grant is made once however often the Grid boots (seed ${SEED})`, async () => {
        console.log(`[P-DEBTWORK-07] seed=${SEED} runs=${RUNS}`);
        await fc.assert(fc.asyncProperty(fc.integer({ min: 1, max: 6 }), fc.bigInt({ min: 0n, max: 5_000n }), async (boots, start) => {
            const db = makeProcurementDb();
            if (start > 0n) db.accts.seedTreasury(start);
            const store = new ProcurementStore(db.pool);
            const ids = genesisBaseParcelIds('genesis');
            const results: boolean[] = [];
            for (let b = 0; b < boots; b++) {
                results.push(await store.foundBase({ gridName: 'genesis', lawRef: GENESIS_BASE.lawRef, deadlineTick: 10_000, currentTick: b, jobs: jobsFor(ids) }));
            }
            expect(results.filter(Boolean)).toHaveLength(1);
            expect(results[0]).toBe(true);
            expect(db.accts.treasuryOf()).toBe(start + GENESIS_FOUNDING_GRANT_WEI);
            const posted = [...db.notices.values()].filter((n) => n.polis_authorization_ref === GENESIS_BASE.lawRef);
            expect(posted).toHaveLength(8);
            expect(posted.reduce((t, n) => t + BigInt(String(n.budget_wei)), 0n)).toBe(GENESIS_FOUNDING_GRANT_WEI);
        }), { seed: SEED, numRuns: RUNS });
    });

    it('the grant is recorded in the audit chain, once', async () => {
        const db = makeProcurementDb();
        const audit = new AuditChain();
        const store = new ProcurementStore(db.pool, audit);
        const args = { gridName: 'genesis', lawRef: GENESIS_BASE.lawRef, deadlineTick: 10_000, currentTick: 3, jobs: jobsFor(genesisBaseParcelIds('genesis')) };
        await store.foundBase(args);
        await store.foundBase(args);
        const grants = audit.all().filter((e) => e.eventType === 'treasury.founding_grant');
        expect(grants).toHaveLength(1);
        expect(grants[0]!.payload).toMatchObject({ amount_wei: '1600', grid_name: 'genesis' });
        expect(audit.all().filter((e) => e.eventType === 'procurement.notice_issued')).toHaveLength(8);
    });

    it('a base job is paid like any other: the worker\'s debt first, from the founding grant', async () => {
        const db = makeProcurementDb();
        const ids = genesisBaseParcelIds('genesis');
        for (const id of ids) db.seedParcel(id);
        const store = new ProcurementStore(db.pool);
        const jobs = jobsFor(ids);
        await store.foundBase({ gridName: 'genesis', lawRef: GENESIS_BASE.lawRef, deadlineTick: 10_000, currentTick: 1, jobs });
        db.seedIou({ iou_id: 'iou:1', creditor: 'did:civic:noesis:owed', debtor: NOUS, amount: 120n, created_tick: 1 });
        await store.takeAtBudget({ gridName: 'genesis', noticeId: jobs[0]!.noticeId, takerDid: NOUS, bidId: 'b', contractId: 'c', escrowId: 'e', currentTick: 2, nowS: 0 });
        expect(db.accts.treasuryOf()).toBe(1_400n);
        await sendTestDesign(store, { gridName: 'genesis', contractId: 'c', holderDid: NOUS, currentTick: 3, nowS: 0 });
        await store.markBuilt({ gridName: 'genesis', contractId: 'c', builderDid: NOUS, currentTick: 3, nowS: 10 * 3600 });   // 10 hours: the full 200
        const r = await store.inspect({ gridName: 'genesis', contractId: 'c', verdict: 'pass', note: 'ok', currentTick: 4, signedBy: 'crew', verdictTimestampS: 10 * 3600 });
        expect(r.payments.map((x) => x.amountWei)).toEqual([120n]);
        expect(r.toWorkerWei).toBe(80n);
        expect(db.accts.balanceOf('did:civic:noesis:owed')).toBe(120n);
        expect(db.accts.balanceOf(NOUS)).toBe(80n);
    });
});
