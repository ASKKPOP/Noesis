/**
 * A Type B's daily compute stipend is paid to the civic treasury: no wei is destroyed
 * (D-MONEY-01; operator decision 2026-12-04, D-MONEY-13).
 *
 *   P-STIPEND-01  Type B treasuries + civic treasury (and every account) hold the same total
 *                 after a stipend as before.
 *   P-STIPEND-02  the amount moved is the stipend, or the whole balance when it holds less; the
 *                 civic treasury gains exactly that; no treasury goes below 0; a Type B with no
 *                 treasury changes nothing.
 *   P-STIPEND-03  left at 0 → dormant (one treasury.dormancy_entered); otherwise low_power
 *                 exactly when the balance left is under 3 × stipend × 30, else active;
 *                 treasury.low_power_entered exactly when crossing from active; one
 *                 treasury.stipend_paid carrying the wei moved; never bios.death.
 *   P-STIPEND-04  the store locks the Type B row (FOR UPDATE) before it writes, and both writes
 *                 happen inside the transaction.
 *
 * Pure planStipend and a stateful sequence against the real TypeBTreasuryStore over the fake
 * database (grid/test/helpers/type-b-treasury-db.ts). FC_SEED / FC_RUNS replay or resize a run.
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { planStipend } from '../../src/typeb/stipend.js';
import type { TreasuryStatus } from '../../src/typeb/donation.js';
import { LOW_POWER_THRESHOLD_MONTHS } from '../../src/typeb/types.js';
import { TypeBTreasuryStore } from '../../src/typeb/type-b-treasury-store.js';
import { AuditChain } from '../../src/audit/chain.js';
import { makeTypeBTreasuryDb } from '../helpers/type-b-treasury-db.js';

const SEED = Number(process.env.FC_SEED ?? Date.now() % 2 ** 31);
const RUNS = Number(process.env.FC_RUNS ?? 10_000);
console.log(`[stipend.property] seed=${SEED} runs=${RUNS} stateful=${RUNS}`);

const G = 'genesis';
const TYPE_BS = ['did:noesis:nous:auto:tb1', 'did:noesis:nous:auto:tb2', 'did:noesis:nous:auto:none'];
const LP = BigInt(LOW_POWER_THRESHOLD_MONTHS) * 30n;

/** Boundary-heavy wei amounts: 0, 1, low-power edges, around 2^53, large. */
const wei = (min: bigint, max = 2n ** 52n): fc.Arbitrary<bigint> => fc.oneof(
    fc.constantFrom(0n, 1n, 2n, 89n, 90n, 91n, 9000n, 2n ** 52n).filter((x) => x >= min && x <= max),
    fc.bigInt({ min, max: 1_000n }),
    fc.bigInt({ min, max: 100_000n }),
    fc.bigInt({ min, max }),
);
const status = fc.constantFrom<TreasuryStatus>('active', 'low_power', 'dormant');
const expectStatus = (after: bigint, stipend: bigint): TreasuryStatus => (after === 0n ? 'dormant' : after < LP * stipend ? 'low_power' : 'active');

describe('planStipend (pure)', () => {
    it('P-STIPEND-01/02: conserves; moves the stipend or the whole balance; never negative', () => {
        fc.assert(fc.property(wei(0n), status, wei(1n), (typeBBalance, st, stipend) => {
            const p = planStipend({ typeBBalance, status: st, stipend });
            expect(p.typeBAfter + p.moved).toBe(typeBBalance);
            expect(p.moved).toBe(typeBBalance < stipend ? typeBBalance : stipend);
            expect(p.typeBAfter >= 0n).toBe(true);
        }), { seed: SEED, numRuns: RUNS });
    });
    it('P-STIPEND-03: dormant at 0, else low_power under 3 × stipend × 30, entered only from active', () => {
        fc.assert(fc.property(wei(0n), status, wei(1n), (typeBBalance, st, stipend) => {
            const p = planStipend({ typeBBalance, status: st, stipend });
            expect(p.status).toBe(expectStatus(p.typeBAfter, stipend));
            expect(p.dormant).toBe(p.typeBAfter === 0n);
            expect(p.enteredLowPower).toBe(p.status === 'low_power' && st === 'active');
        }), { seed: SEED, numRuns: RUNS });
    });
    it('a non-positive stipend is never planned', () => {
        fc.assert(fc.property(fc.bigInt({ min: -(2n ** 64n), max: 0n }), (stipend) => {
            expect(() => planStipend({ typeBBalance: 10n, status: 'active', stipend })).toThrow('invalid_amount');
        }), { seed: SEED, numRuns: 1_000 });
    });
});

type Step = { typeB: number; stipend: bigint };
const stepArb: fc.Arbitrary<Step> = fc.record({ typeB: fc.nat(TYPE_BS.length - 1), stipend: wei(1n) });
const seedArb = fc.record({
    civic: fc.option(wei(0n), { nil: undefined }),
    tb: fc.tuple(fc.record({ bal: wei(0n), st: status }), fc.record({ bal: wei(0n), st: status })),
});

describe('TypeBTreasuryStore.payStipend (stateful, real store over the fake database)', () => {
    it('P-STIPEND-01..04 hold after every step of any sequence of stipends', async () => {
        const cov = { full: 0, partial: 0, dormant: 0, lowPowerEntered: 0, missing: 0, noCivicRow: 0 };
        await fc.assert(fc.asyncProperty(seedArb, fc.array(stepArb, { minLength: 1, maxLength: 12 }), async (seed, steps) => {
            const db = await makeTypeBTreasuryDb();
            if (seed.civic !== undefined) db.seedTreasury(seed.civic);
            seed.tb.forEach((t, i) => db.seedTypeB(TYPE_BS[i]!, { bios_balance: t.st === 'dormant' ? 0n : t.bal, status: t.st }));
            const audit = new AuditChain();
            const store = new TypeBTreasuryStore(db.pool, audit);
            const start = db.totalWei();
            const query = (db.pool as unknown as { query: { mock: { calls: unknown[][] } } }).query;
            const count = (t: string): number => audit.query({ eventType: t }).length;
            let tick = 0;
            for (const s of steps) {
                tick++;
                const tb = TYPE_BS[s.typeB]!;
                const civicBefore = db.treasuryOf();
                const rowBefore = db.typeBOf(tb);
                const paidBefore = count('treasury.stipend_paid'); const dormBefore = count('treasury.dormancy_entered'); const lpBefore = count('treasury.low_power_entered');
                const callsBefore = query.mock.calls.length;
                const r = await store.payStipend({ gridName: G, typeBDid: tb, stipendWei: s.stipend, tick });
                // P-STIPEND-01
                expect(db.totalWei()).toBe(start);
                expect(count('bios.death')).toBe(0);
                if (r === null) {
                    cov.missing++;
                    expect(rowBefore).toBeUndefined();
                    expect(db.treasuryOf()).toBe(civicBefore);
                    expect(count('treasury.stipend_paid')).toBe(paidBefore);
                    continue;
                }
                if (seed.civic === undefined && civicBefore === 0n) cov.noCivicRow++;
                // P-STIPEND-02
                const moved = rowBefore!.bios_balance < s.stipend ? rowBefore!.bios_balance : s.stipend;
                if (moved === s.stipend) cov.full++; else cov.partial++;
                expect(r.paid).toBe(moved);
                expect(db.treasuryOf()).toBe(civicBefore + moved);
                expect(db.typeBOf(tb)!.bios_balance).toBe(rowBefore!.bios_balance - moved);
                expect(r.balance).toBe(rowBefore!.bios_balance - moved);
                expect(r.balance >= 0n).toBe(true);
                // P-STIPEND-03
                const want = expectStatus(r.balance, s.stipend);
                expect(r.status).toBe(want);
                expect(db.typeBOf(tb)!.status).toBe(want);
                expect(count('treasury.stipend_paid') - paidBefore).toBe(1);
                expect(audit.query({ eventType: 'treasury.stipend_paid' }).at(-1)!.payload).toMatchObject({ stipend_amount: Number(moved) });
                expect(count('treasury.dormancy_entered') - dormBefore).toBe(want === 'dormant' ? 1 : 0);
                const entered = want === 'low_power' && rowBefore!.status === 'active';
                if (want === 'dormant') cov.dormant++;
                if (entered) cov.lowPowerEntered++;
                expect(count('treasury.low_power_entered') - lpBefore).toBe(entered ? 1 : 0);
                // P-STIPEND-04: the Type B row is locked before any write.
                const sqls = query.mock.calls.slice(callsBefore).map((c) => String(c[0]).replace(/\s+/g, ' '));
                const lockT = sqls.findIndex((q) => /FROM type_b_treasury .*FOR UPDATE/.test(q));
                const firstWrite = sqls.findIndex((q) => /^\s*(UPDATE|INSERT) /.test(q));
                expect(lockT).toBeGreaterThanOrEqual(0);
                expect(firstWrite).toBeGreaterThan(lockT);
            }
        }), { seed: SEED, numRuns: RUNS });
        console.log(`[stipend.property] coverage ${JSON.stringify(cov)}`);
        for (const v of Object.values(cov)) expect(v).toBeGreaterThan(0);
    }, 300_000);
});
