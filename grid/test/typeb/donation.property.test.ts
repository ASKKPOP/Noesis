/**
 * A donation to a Type B treasury is the donor's own wei (D-MONEY-01: no internal mint).
 *
 *   P-DONATE-01  donor + treasury (and every other balance) hold the same total after a
 *                donation as before, whether it is accepted or refused.
 *   P-DONATE-02  a donation the donor cannot cover is refused and changes nothing: no balance,
 *                no status, no audit event; no balance ever goes below 0.
 *   P-DONATE-03  an accepted donation moves exactly the amount, donor down and treasury up; the
 *                treasury is revived (and treasury.revived emitted) exactly when it was dormant
 *                and now reaches the revival threshold.
 *   P-DONATE-04  the store locks the treasury row and the donor's account (FOR UPDATE), in that
 *                order, before it writes either; the write happens inside the transaction.
 *
 * Pure planDonation and a stateful sequence against the real TypeBTreasuryStore over the fake
 * database (grid/test/helpers/type-b-treasury-db.ts). FC_SEED / FC_RUNS replay or resize a run.
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { planDonation, type TreasuryStatus } from '../../src/typeb/donation.js';
import { TypeBTreasuryStore } from '../../src/typeb/type-b-treasury-store.js';
import { REVIVAL_THRESHOLD_BIOS } from '../../src/typeb/types.js';
import { AuditChain } from '../../src/audit/chain.js';
import { makeTypeBTreasuryDb } from '../helpers/type-b-treasury-db.js';

const SEED = Number(process.env.FC_SEED ?? Date.now() % 2 ** 31);
const RUNS = Number(process.env.FC_RUNS ?? 10_000);
const STATEFUL_RUNS = RUNS;
console.log(`[donation.property] seed=${SEED} runs=${RUNS} stateful=${STATEFUL_RUNS}`);

const G = 'genesis';
const DONORS = ['did:civic:noesis:d-a', 'did:civic:noesis:d-b', 'did:civic:noesis:d-c'];
const TYPE_BS = ['did:noesis:nous:auto:tb1', 'did:noesis:nous:auto:tb2', 'did:noesis:nous:auto:none'];
const THRESHOLD = BigInt(REVIVAL_THRESHOLD_BIOS);
const MAX = 2n ** 63n - 1n; // BIGINT column ceiling

/** Boundary-heavy wei amounts: 0, 1, threshold edges, large, near the column ceiling. */
const wei = (min: bigint): fc.Arbitrary<bigint> => fc.oneof(
    fc.constantFrom(0n, 1n, THRESHOLD - 1n, THRESHOLD, THRESHOLD + 1n, 2n ** 53n, 2n ** 53n + 1n).filter((x) => x >= min),
    fc.bigInt({ min, max: 1_000n }),
    fc.bigInt({ min, max: 2n ** 62n }),
);
const status = fc.constantFrom<TreasuryStatus>('active', 'low_power', 'dormant');

describe('planDonation (pure)', () => {
    it('P-DONATE-01: the total is the same after as before, accepted or refused', () => {
        fc.assert(fc.property(wei(0n), wei(0n), status, wei(1n), (donorBalance, treasuryBalance, st, amount) => {
            const p = planDonation({ donorBalance, treasuryBalance, status: st, amount });
            const after = p.ok ? p.donorAfter + p.treasuryAfter : donorBalance + treasuryBalance;
            expect(after).toBe(donorBalance + treasuryBalance);
        }), { seed: SEED, numRuns: RUNS });
    });
    it('P-DONATE-02: refused exactly when the donor holds less than the amount; never negative', () => {
        fc.assert(fc.property(wei(0n), wei(0n), status, wei(1n), (donorBalance, treasuryBalance, st, amount) => {
            const p = planDonation({ donorBalance, treasuryBalance, status: st, amount });
            expect(p.ok).toBe(donorBalance >= amount);
            if (p.ok) expect(p.donorAfter >= 0n).toBe(true);
        }), { seed: SEED, numRuns: RUNS });
    });
    it('P-DONATE-03: exact amounts; revived exactly when dormant and reaching the threshold', () => {
        fc.assert(fc.property(wei(0n), wei(0n), status, wei(1n), (donorBalance, treasuryBalance, st, amount) => {
            const p = planDonation({ donorBalance, treasuryBalance, status: st, amount });
            if (!p.ok) return;
            expect(p.donorAfter).toBe(donorBalance - amount);
            expect(p.treasuryAfter).toBe(treasuryBalance + amount);
            const revive = st === 'dormant' && treasuryBalance + amount >= THRESHOLD;
            expect(p.revived).toBe(revive);
            expect(p.status).toBe(revive ? 'active' : st);
        }), { seed: SEED, numRuns: RUNS });
    });
    it('a non-positive amount is never planned', () => {
        fc.assert(fc.property(fc.bigInt({ min: -(2n ** 64n), max: 0n }), (amount) => {
            expect(() => planDonation({ donorBalance: 10n, treasuryBalance: 0n, status: 'active', amount })).toThrow('invalid_amount');
        }), { seed: SEED, numRuns: 1_000 });
    });
});

type Step = { donor: number; typeB: number; amount: bigint };
const stepArb: fc.Arbitrary<Step> = fc.record({ donor: fc.nat(DONORS.length - 1), typeB: fc.nat(TYPE_BS.length - 1), amount: wei(1n) });
const seedArb = fc.record({
    donors: fc.tuple(wei(0n), wei(0n), wei(0n)),
    tb: fc.tuple(fc.record({ bal: wei(0n), st: status }), fc.record({ bal: wei(0n), st: status })),
});

describe('TypeBTreasuryStore.donate (stateful, real store over the fake database)', () => {
    it('P-DONATE-01..04 hold after every step of any sequence of donations', async () => {
        const cov = { accepted: 0, refused: 0, missing: 0, revived: 0 };
        await fc.assert(fc.asyncProperty(seedArb, fc.array(stepArb, { minLength: 1, maxLength: 12 }), async (seed, steps) => {
            const db = await makeTypeBTreasuryDb();
            DONORS.forEach((d, i) => db.seedAccount(d, seed.donors[i]!));
            // A dormant treasury holds less than the revival threshold (as payStipend leaves it).
            seed.tb.forEach((t, i) => db.seedTypeB(TYPE_BS[i]!, { bios_balance: t.st === 'dormant' ? 0n : t.bal, status: t.st }));
            const audit = new AuditChain();
            const store = new TypeBTreasuryStore(db.pool, audit);
            const start = db.totalWei();
            const query = (db.pool as unknown as { query: { mock: { calls: unknown[][] } } }).query;
            let tick = 0;
            for (const s of steps) {
                tick++;
                const donor = DONORS[s.donor]!; const tb = TYPE_BS[s.typeB]!;
                const donorBefore = db.balanceOf(donor);
                const rowBefore = db.typeBOf(tb);
                const revivedBefore = audit.query({ eventType: 'treasury.revived' }).length;
                const callsBefore = query.mock.calls.length;
                // Keep the generated amounts inside the BIGINT column, as MySQL would refuse.
                if (rowBefore && rowBefore.bios_balance + s.amount > MAX) continue;
                let r: Awaited<ReturnType<TypeBTreasuryStore['donate']>> | 'refused';
                try {
                    r = await store.donate({ gridName: G, donorDid: donor, typeBDid: tb, amountWei: s.amount, tick });
                } catch (e) {
                    expect((e as Error).message).toBe('insufficient_balance');
                    r = 'refused';
                }
                const revivedAfter = audit.query({ eventType: 'treasury.revived' }).length;
                // P-DONATE-01
                expect(db.totalWei()).toBe(start);
                for (const d of DONORS) expect(db.balanceOf(d) >= 0n).toBe(true);
                if (r === 'refused' || r === null) {
                    // P-DONATE-02 (and a missing treasury): nothing changes.
                    if (r === 'refused') { cov.refused++; expect(donorBefore < s.amount).toBe(true); } else { cov.missing++; expect(rowBefore).toBeUndefined(); }
                    expect(db.balanceOf(donor)).toBe(donorBefore);
                    expect(db.typeBOf(tb)).toEqual(rowBefore);
                    expect(revivedAfter).toBe(revivedBefore);
                    continue;
                }
                cov.accepted++;
                // P-DONATE-03
                expect(donorBefore >= s.amount).toBe(true);
                expect(db.balanceOf(donor)).toBe(donorBefore - s.amount);
                expect(r.donorBalance).toBe(donorBefore - s.amount);
                expect(db.typeBOf(tb)!.bios_balance).toBe(rowBefore!.bios_balance + s.amount);
                expect(r.balance).toBe(rowBefore!.bios_balance + s.amount);
                const revive = rowBefore!.status === 'dormant' && rowBefore!.bios_balance + s.amount >= THRESHOLD;
                if (revive) cov.revived++;
                expect(r.revived).toBe(revive);
                expect(db.typeBOf(tb)!.status).toBe(revive ? 'active' : rowBefore!.status);
                expect(revivedAfter - revivedBefore).toBe(revive ? 1 : 0);
                // P-DONATE-04: both rows locked, treasury first, before any write.
                const sqls = query.mock.calls.slice(callsBefore).map((c) => String(c[0]).replace(/\s+/g, ' '));
                const lockT = sqls.findIndex((q) => /FROM type_b_treasury .*FOR UPDATE/.test(q));
                const lockA = sqls.findIndex((q) => /FROM nous_accounts .*FOR UPDATE/.test(q));
                const firstWrite = sqls.findIndex((q) => /^\s*UPDATE /.test(q));
                expect(lockT).toBeGreaterThanOrEqual(0);
                expect(lockA).toBeGreaterThan(lockT);
                expect(firstWrite).toBeGreaterThan(lockA);
            }
        }), { seed: SEED, numRuns: STATEFUL_RUNS });
        console.log(`[donation.property] coverage ${JSON.stringify(cov)}`);
        expect(cov.accepted).toBeGreaterThan(0);
        expect(cov.refused).toBeGreaterThan(0);
        expect(cov.missing).toBeGreaterThan(0);
        expect(cov.revived).toBeGreaterThan(0);
    }, 300_000);
});
