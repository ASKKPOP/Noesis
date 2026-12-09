/**
 * Build jobs pay debts (operator 2026-12-01) — a stateful property test on the real
 * ProcurementStore over the fake build-job database.
 *
 * Random sequences of: a law posts a job on a parcel, a Nous takes a job, the taker says it is
 * built, the crew passes or fails it, a new debt appears. After every step:
 *   P-DEBTWORK-02  no wei is created or lost: treasury + every account + funded escrow is constant.
 *   P-DEBTWORK-03  a pass pays the worker only once none of its debts is left outstanding.
 *   P-DEBTWORK-04  a contract is paid at most once, only after the crew passed it from `built`;
 *                  a Nous never holds two live jobs.
 *   P-DEBTWORK-05  no debt grows and none goes below 1 while outstanding.
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { ProcurementStore } from '../../src/economy/procurement-store.js';
import { makeProcurementDb, sendTestDesign } from '../helpers/procurement-db.js';
import { buildJobPay } from '../../src/economy/working-time.js';

const SEED = Number(process.env.FC_SEED ?? Date.now() % 2 ** 31);
const RUNS = Number(process.env.FC_RUNS ?? 1_000);
const G = 'genesis';
const NOUS = ['did:civic:noesis:n-a', 'did:civic:noesis:n-b', 'did:civic:noesis:n-c'];
const PARCELS = ['genesis:infrastructure:0101', 'genesis:infrastructure:0102', 'genesis:infrastructure:0103'];

type Step =
    | { k: 'post'; parcel: number; budget: bigint; rate: bigint | null; kind: string; threshold: bigint | null }
    | { k: 'take'; nous: number; notice: number }
    | { k: 'built'; nous: number; contract: number; byWinner: boolean }
    | { k: 'inspect'; contract: number; pass: boolean; signer: 'crew' | 'portal' }
    | { k: 'debt'; debtor: number; creditor: number; amount: bigint };

const cov = { pass: 0, fail: 0, withDebt: 0, partial: 0, debtAndRest: 0, portal: 0, wrongSigner: 0 };
/** Each step is ten minutes of real time, so working time spans minutes to hours. */
const SECS_PER_STEP = 600;

const step: fc.Arbitrary<Step> = fc.oneof(
    { weight: 2, arbitrary: fc.record({ k: fc.constant('post' as const), parcel: fc.nat(2), budget: fc.bigInt({ min: 1n, max: 500n }), rate: fc.option(fc.bigInt({ min: 1n, max: 400n }), { nil: null }), kind: fc.constantFrom('civic_hall', 'civic_hall', 'power_plant', 'polis_hall', 'switchgear'), threshold: fc.option(fc.bigInt({ min: 1n, max: 500n }), { nil: null }) }) },
    { weight: 3, arbitrary: fc.record({ k: fc.constant('take' as const), nous: fc.nat(2), notice: fc.nat(1000) }) },
    { weight: 4, arbitrary: fc.record({ k: fc.constant('built' as const), nous: fc.nat(2), contract: fc.nat(1000), byWinner: fc.integer({ min: 0, max: 4 }).map((n) => n > 0) }) },
    { weight: 4, arbitrary: fc.record({ k: fc.constant('inspect' as const), contract: fc.nat(1000), pass: fc.boolean(), signer: fc.constantFrom('crew' as const, 'portal' as const) }) },
    { weight: 4, arbitrary: fc.record({ k: fc.constant('debt' as const), debtor: fc.nat(2), creditor: fc.nat(2), amount: fc.bigInt({ min: 1n, max: 300n }) }) },
);

async function run(steps: Step[]): Promise<void> {
    const db = makeProcurementDb();
    for (const p of PARCELS) db.seedParcel(p);
    db.accts.seedTreasury(1_000n);
    const store = new ProcurementStore(db.pool);
    const noticeIds: string[] = [];
    const contractIds: string[] = [];
    const lastAmount = new Map<string, bigint>();
    let tick = 1;
    let iouSeq = 0;
    let order = 0;
    const total = () => {
        let t = db.accts.treasuryOf();
        for (const d of NOUS) t += db.accts.balanceOf(d);
        for (const e of db.escrow.values()) if (e.status === 'funded') t += BigInt(String(e.amount_wei));
        return t;
    };
    const start = total();

    for (const s of steps) {
        tick++;
        const settledBefore = new Map([...db.contracts.values()].map((c) => [String(c.contract_id), String(c.status)]));
        try {
            if (s.k === 'post') {
                const id = `notice-${noticeIds.length}`;
                await store.issueNotice({ gridName: G, noticeId: id, polisAuthorizationRef: `law:${id}`, title: 'Civic hall', spec: 's', budgetWei: s.budget, zone: 'infrastructure', functionType: s.kind, deadlineTick: tick + 100, currentTick: tick, parcelId: PARCELS[s.parcel]!, structureName: 'Hall', importantThresholdWei: s.threshold, ...(s.rate === null ? {} : { rateWeiPerHour: s.rate }) });
                noticeIds.push(id);
            } else if (s.k === 'take') {
                if (noticeIds.length === 0) continue;
                const n = noticeIds[s.notice % noticeIds.length]!;
                const cid = `contract-${contractIds.length}`;
                await store.takeAtBudget({ gridName: G, noticeId: n, takerDid: NOUS[s.nous]!, bidId: `bid-${cid}`, contractId: cid, escrowId: `esc-${cid}`, currentTick: tick, nowS: tick * SECS_PER_STEP });
                contractIds.push(cid);
                db.contracts.get(cid)!.take_order = ++order;
            } else if (s.k === 'built') {
                if (contractIds.length === 0) continue;
                const c = contractIds[s.contract % contractIds.length]!;
                const builder = s.byWinner ? String(db.contracts.get(c)!.winner_did) : NOUS[s.nous]!;
                // D-MONEY-14: a build job needs its design first; only its holder, while active, can send one.
                await sendTestDesign(store, { gridName: G, contractId: c, holderDid: builder, currentTick: tick, nowS: tick * SECS_PER_STEP }).catch(() => undefined);
                await store.markBuilt({ gridName: G, contractId: c, builderDid: builder, currentTick: tick, nowS: tick * SECS_PER_STEP });
            } else if (s.k === 'inspect') {
                if (contractIds.length === 0) continue;
                const c = contractIds[s.contract % contractIds.length]!;
                const statusBefore = settledBefore.get(c);
                const winner = String(db.contracts.get(c)!.winner_did);
                const row = { ...db.contracts.get(c)! };
                const notice = db.notices.get(String(row.notice_id))!;
                // P-DEBTWORK-10: the wrong inspector moves nothing.
                const needed = notice.importance === 'important' ? 'portal' : 'crew';
                if (s.signer !== needed) {
                    const moneyBefore = total();
                    await expect(store.inspect({ gridName: G, contractId: c, verdict: s.pass ? 'pass' : 'fail', note: 'n', currentTick: tick, signedBy: s.signer, verdictTimestampS: tick * SECS_PER_STEP }))
                        .rejects.toThrow(statusBefore === 'built' ? (needed === 'portal' ? 'needs_portal_inspector' : 'routine_job_crew_inspects') : /contract_not_built/);
                    expect(db.contracts.get(c)!.status).toBe(statusBefore);
                    expect(total()).toBe(moneyBefore);
                    cov.wrongSigner++;
                    continue;
                }
                const r = await store.inspect({ gridName: G, contractId: c, verdict: s.pass ? 'pass' : 'fail', note: 'n', currentTick: tick, signedBy: s.signer, verdictTimestampS: tick * SECS_PER_STEP });
                if (needed === 'portal') cov.portal++;
                // P-DEBTWORK-04: only a `built` contract is judged.
                expect(statusBefore).toBe('built');
                // P-DEBTWORK-08: a pass pays the whole wage, a fail the working time; never above the cap.
                expect(r.paidWei).toBe(buildJobPay({
                    passed: s.pass,
                    rateWeiPerHour: notice.rate_wei_per_hour === null ? null : BigInt(String(notice.rate_wei_per_hour)),
                    capWei: BigInt(String(row.award_wei)), takenAtS: Number(row.taken_at_s), builtAtS: Number(row.built_at_s),
                }));
                expect(r.paidWei <= BigInt(String(row.award_wei))).toBe(true);
                // Pay per hall (owner 2026-12-09): a pass pays the whole award, however fast.
                if (s.pass) expect(r.paidWei).toBe(BigInt(String(row.award_wei)));
                expect(r.payments.reduce((t, x) => t + x.amountWei, 0n) + r.toWorkerWei).toBe(r.paidWei);
                if (r.verdict === 'fail') {
                    cov.fail++;
                    db.contracts.get(c)!.fired_order = ++order;
                    // Fired: the job opens again, and this Nous can never take it.
                    expect(db.contracts.get(c)!.status).toBe('fired');
                    // reopened while it can still be taken (deadline not passed), else cancelled
                    expect(notice.status).toBe(tick <= Number(notice.deadline_tick) ? 'open' : 'cancelled');
                    await expect(store.takeAtBudget({ gridName: G, noticeId: String(row.notice_id), takerDid: winner, bidId: 'x', contractId: `retake-${c}`, escrowId: 'y', currentTick: tick, nowS: tick * SECS_PER_STEP })).rejects.toThrow(/barred_after_firing|already_has_job|insufficient_treasury_wei|notice_expired/);
                }
                {
                    cov.pass++;
                    if (r.payments.length > 0) cov.withDebt++;
                    if (r.payments.some((p) => !p.full)) cov.partial++;
                    if (r.toWorkerWei > 0n && r.payments.length > 0) cov.debtAndRest++;
                }
                if (r.toWorkerWei > 0n) {
                    // P-DEBTWORK-03: the worker is paid only when it owes nothing any more.
                    const left = [...db.ious.values()].filter((i) => i.debtor_civic_did === winner && i.settled_tick === null);
                    expect(left).toEqual([]);
                }
            } else {
                if (s.debtor === s.creditor) continue;
                const id = `iou:${++iouSeq}`;
                db.seedIou({ iou_id: id, creditor: NOUS[s.creditor]!, debtor: NOUS[s.debtor]!, amount: s.amount, created_tick: tick });
            }
        } catch (e) {
            const msg = (e as Error).message;
            expect(msg).toMatch(/^(parcel_has_job|notice_not_open|notice_expired|already_has_job|insufficient_treasury_wei|contract_not_found|not_winner|contract_not_active|contract_not_built|parcel_not_buildable|barred_after_firing)/);
        }
        // P-DEBTWORK-02: conservation after every step.
        expect(total()).toBe(start);
        for (const c of db.contracts.values()) {
            // P-DEBTWORK-04: paid at most once.
            expect(Number(c.settled_count)).toBeLessThanOrEqual(1);
        }
        for (const d of NOUS) {
            const live = [...db.contracts.values()].filter((c) => c.winner_did === d && (c.status === 'active' || c.status === 'built'));
            expect(live.length).toBeLessThanOrEqual(1);
        }
        // P-DEBTWORK-04: a Nous fired once never holds another build job (taken after the firing).
        for (const c of db.contracts.values()) {
            if (c.status !== 'active' && c.status !== 'built') continue;
            const firedBefore = [...db.contracts.values()].some((f) => f.status === 'fired' && f.winner_did === c.winner_did && Number(f.fired_order ?? -1) < Number(c.take_order));
            expect(firedBefore).toBe(false);
        }
        // P-DEBTWORK-10: every judged job was judged by the right inspector.
        for (const c of db.contracts.values()) {
            if (c.status !== 'settled' && c.status !== 'fired') continue;
            const imp = db.notices.get(String(c.notice_id))!.importance;
            expect(c.verdict_by).toBe(imp === 'important' ? 'portal' : 'crew');
        }
        // P-DEBTWORK-05: a debt never grows, and an outstanding one stays ≥ 1.
        for (const i of db.ious.values()) {
            const now = BigInt(String(i.amount_wei));
            const before = lastAmount.get(String(i.iou_id));
            if (before !== undefined) expect(now <= before).toBe(true);
            if (i.settled_tick === null) expect(now >= 1n).toBe(true);
            lastAmount.set(String(i.iou_id), now);
        }
    }
}

describe('build jobs pay debts — stateful', () => {
    it(`P-DEBTWORK-02/03/04/05 hold over random sequences (seed ${SEED})`, async () => {
        console.log(`[P-DEBTWORK-04 stateful] seed=${SEED} runs=${RUNS}`);
        await fc.assert(fc.asyncProperty(fc.array(step, { minLength: 10, maxLength: 40 }), run), { seed: SEED, numRuns: RUNS });
        // The sequences must actually reach paid passes, with debts, in part and in full.
        console.log(`[P-DEBTWORK-04 stateful] coverage ${JSON.stringify(cov)}`);
        expect(cov.withDebt).toBeGreaterThan(RUNS / 20);
        expect(cov.partial).toBeGreaterThan(0);
        expect(cov.debtAndRest).toBeGreaterThan(0);
        expect(cov.fail).toBeGreaterThan(0);
        expect(cov.portal).toBeGreaterThan(0);
        expect(cov.wrongSigner).toBeGreaterThan(0);
    }, 120_000);

    it('a worker with debts: the crew pass pays the oldest creditor first, the rest to the worker', async () => {
        const db = makeProcurementDb();
        db.seedParcel(PARCELS[0]!);
        db.accts.seedTreasury(1_000n);
        const store = new ProcurementStore(db.pool);
        await store.issueNotice({ gridName: G, noticeId: 'n1', polisAuthorizationRef: 'pps:1', title: 'Hall', spec: 's', budgetWei: 300n, zone: 'infrastructure', functionType: 'hall', deadlineTick: 99, currentTick: 1, parcelId: PARCELS[0]!, structureName: 'Hall' });
        db.seedIou({ iou_id: 'iou:2', creditor: NOUS[2]!, debtor: NOUS[0]!, amount: 120n, created_tick: 5 });
        db.seedIou({ iou_id: 'iou:1', creditor: NOUS[1]!, debtor: NOUS[0]!, amount: 100n, created_tick: 2 });
        await store.takeAtBudget({ gridName: G, noticeId: 'n1', takerDid: NOUS[0]!, bidId: 'b', contractId: 'c', escrowId: 'e', currentTick: 6, nowS: 0 });
        expect(db.accts.treasuryOf()).toBe(700n);
        await expect(store.inspect({ gridName: G, contractId: 'c', verdict: 'pass', note: '', currentTick: 7, signedBy: 'crew', verdictTimestampS: 7 })).rejects.toThrow('contract_not_built');
        await sendTestDesign(store, { gridName: G, contractId: 'c', holderDid: NOUS[0]!, currentTick: 9, nowS: 0 });
        await store.markBuilt({ gridName: G, contractId: 'c', builderDid: NOUS[0]!, currentTick: 9, nowS: 9 });
        const r = await store.inspect({ gridName: G, contractId: 'c', verdict: 'pass', note: 'ok', currentTick: 10, signedBy: 'crew', verdictTimestampS: 10 });
        expect(r.payments.map((p) => [p.iouId, p.amountWei, p.full])).toEqual([['iou:1', 100n, true], ['iou:2', 120n, true]]);
        expect(r.toWorkerWei).toBe(80n);
        expect(db.accts.balanceOf(NOUS[1]!)).toBe(100n);
        expect(db.accts.balanceOf(NOUS[2]!)).toBe(120n);
        expect(db.accts.balanceOf(NOUS[0]!)).toBe(80n);
        expect(db.parcels.get(PARCELS[0]!)!.structure_type).toBe('venue');
        // A replayed pass does nothing.
        await expect(store.inspect({ gridName: G, contractId: 'c', verdict: 'pass', note: 'ok', currentTick: 11, signedBy: 'crew', verdictTimestampS: 11 })).rejects.toThrow('contract_not_built');
        expect(db.accts.balanceOf(NOUS[0]!)).toBe(80n);
    });

    it('a fail after the deadline pays the time and cancels the job instead of reopening it', async () => {
        const db = makeProcurementDb();
        db.seedParcel(PARCELS[0]!);
        db.accts.seedTreasury(1_000n);
        const store = new ProcurementStore(db.pool);
        await store.issueNotice({ gridName: G, noticeId: 'n1', polisAuthorizationRef: 'pps:1', title: 'Hall', spec: 's', budgetWei: 200n, zone: 'infrastructure', functionType: 'hall', deadlineTick: 5, currentTick: 1, parcelId: PARCELS[0]!, structureName: 'Hall' });
        await store.takeAtBudget({ gridName: G, noticeId: 'n1', takerDid: NOUS[0]!, bidId: 'b', contractId: 'c', escrowId: 'e', currentTick: 2, nowS: 0 });
        await sendTestDesign(store, { gridName: G, contractId: 'c', holderDid: NOUS[0]!, currentTick: 9, nowS: 0 });
        await store.markBuilt({ gridName: G, contractId: 'c', builderDid: NOUS[0]!, currentTick: 9, nowS: 10 });
        await store.inspect({ gridName: G, contractId: 'c', verdict: 'fail', note: 'x', currentTick: 9, signedBy: 'crew', verdictTimestampS: 10 });
        expect(db.notices.get('n1')!.status).toBe('cancelled');
    });

    it('working time: 20 wei an hour, 3 hours worked, failed: 60 paid, the rest back, the Nous fired', async () => {
        const db = makeProcurementDb();
        db.seedParcel(PARCELS[0]!);
        db.accts.seedTreasury(1_000n);
        const store = new ProcurementStore(db.pool);
        await store.issueNotice({ gridName: G, noticeId: 'n1', polisAuthorizationRef: 'pps:1', title: 'Hall', spec: 's', budgetWei: 200n, zone: 'infrastructure', functionType: 'hall', deadlineTick: 99, currentTick: 1, parcelId: PARCELS[0]!, structureName: 'Hall', rateWeiPerHour: 20n });
        await store.takeAtBudget({ gridName: G, noticeId: 'n1', takerDid: NOUS[0]!, bidId: 'b', contractId: 'c', escrowId: 'e', currentTick: 2, nowS: 1_000 });
        await sendTestDesign(store, { gridName: G, contractId: 'c', holderDid: NOUS[0]!, currentTick: 3, nowS: 0 });
        await store.markBuilt({ gridName: G, contractId: 'c', builderDid: NOUS[0]!, currentTick: 3, nowS: 1_000 + 3 * 3600 });
        const r = await store.inspect({ gridName: G, contractId: 'c', verdict: 'fail', note: 'wall missing', currentTick: 4, signedBy: 'crew', verdictTimestampS: 1_000 + 3 * 3600 });
        expect(r.paidWei).toBe(60n);
        expect(db.accts.balanceOf(NOUS[0]!)).toBe(60n);
        expect(db.accts.treasuryOf()).toBe(940n);                      // 1000 − 200 + 140 back
        expect(db.contracts.get('c')!.status).toBe('fired');
        expect(db.parcels.get(PARCELS[0]!)!.structure_type).toBeNull(); // no hall on a fail
        await expect(store.takeAtBudget({ gridName: G, noticeId: 'n1', takerDid: NOUS[0]!, bidId: 'b2', contractId: 'c2', escrowId: 'e2', currentTick: 5, nowS: 20_000 })).rejects.toThrow('barred_after_firing');
        await store.takeAtBudget({ gridName: G, noticeId: 'n1', takerDid: NOUS[1]!, bidId: 'b3', contractId: 'c3', escrowId: 'e3', currentTick: 5, nowS: 20_000 });
        expect(db.contracts.get('c3')!.status).toBe('active');
        // barred from every other build job too
        db.seedParcel(PARCELS[1]!);
        await store.issueNotice({ gridName: G, noticeId: 'n2', polisAuthorizationRef: 'pps:2', title: 'Hall 2', spec: 's', budgetWei: 100n, zone: 'infrastructure', functionType: 'hall', deadlineTick: 99, currentTick: 5, parcelId: PARCELS[1]!, structureName: 'Hall 2', rateWeiPerHour: 20n });
        await expect(store.takeAtBudget({ gridName: G, noticeId: 'n2', takerDid: NOUS[0]!, bidId: 'b4', contractId: 'c4', escrowId: 'e4', currentTick: 6, nowS: 21_000 })).rejects.toThrow('barred_after_firing');
    });

    it('more debt than wage: every wei goes to creditors, the last debt is paid in part', async () => {
        const db = makeProcurementDb();
        db.seedParcel(PARCELS[0]!);
        db.accts.seedTreasury(500n);
        const store = new ProcurementStore(db.pool);
        await store.issueNotice({ gridName: G, noticeId: 'n1', polisAuthorizationRef: 'law:1', title: 'Hall', spec: 's', budgetWei: 150n, zone: 'infrastructure', functionType: 'hall', deadlineTick: 99, currentTick: 1, parcelId: PARCELS[0]!, structureName: 'Hall' });
        db.seedIou({ iou_id: 'iou:1', creditor: NOUS[1]!, debtor: NOUS[0]!, amount: 100n, created_tick: 1 });
        db.seedIou({ iou_id: 'iou:2', creditor: NOUS[2]!, debtor: NOUS[0]!, amount: 100n, created_tick: 2 });
        await store.takeAtBudget({ gridName: G, noticeId: 'n1', takerDid: NOUS[0]!, bidId: 'b', contractId: 'c', escrowId: 'e', currentTick: 3, nowS: 0 });
        await sendTestDesign(store, { gridName: G, contractId: 'c', holderDid: NOUS[0]!, currentTick: 4, nowS: 0 });
        await store.markBuilt({ gridName: G, contractId: 'c', builderDid: NOUS[0]!, currentTick: 4, nowS: 4 });
        const r = await store.inspect({ gridName: G, contractId: 'c', verdict: 'pass', note: '', currentTick: 5, signedBy: 'crew', verdictTimestampS: 5 });
        expect(r.toWorkerWei).toBe(0n);
        expect(db.ious.get('iou:2')!.amount_wei).toBe(50n);
        expect(db.ious.get('iou:2')!.settled_tick).toBeNull();
        expect(db.accts.balanceOf(NOUS[2]!)).toBe(50n);
    });
});
