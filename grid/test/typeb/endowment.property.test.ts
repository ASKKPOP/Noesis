/**
 * Endowing a Type B is the Grid's own wei, moved out of the civic treasury (D-MONEY-01).
 *
 *   P-ENDOW-01  civic treasury + every Type B treasury (and every account) hold the same total
 *               after an endowment as before, whether it is accepted or refused.
 *   P-ENDOW-02  an endowment the civic treasury cannot cover is refused and changes nothing: no
 *               balance, no status, no audit event; the civic treasury never goes below 0.
 *   P-ENDOW-03  an accepted endowment moves exactly the amount, civic treasury down and Type B
 *               up; the Type B is active after (created if it had no treasury), and exactly one
 *               treasury.endowment_granted is emitted.
 *   P-ENDOW-04  the store locks the Type B row and then the civic treasury (FOR UPDATE) before it
 *               writes either; the writes happen inside the transaction.
 *
 * Pure planEndowment and a stateful sequence against the real TypeBTreasuryStore over the fake
 * database (grid/test/helpers/type-b-treasury-db.ts). FC_SEED / FC_RUNS replay or resize a run.
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { planEndowment } from '../../src/typeb/endowment.js';
import type { TreasuryStatus } from '../../src/typeb/donation.js';
import { TypeBTreasuryStore } from '../../src/typeb/type-b-treasury-store.js';
import { AuditChain } from '../../src/audit/chain.js';
import { makeTypeBTreasuryDb } from '../helpers/type-b-treasury-db.js';

const SEED = Number(process.env.FC_SEED ?? Date.now() % 2 ** 31);
const RUNS = Number(process.env.FC_RUNS ?? 10_000);
console.log(`[endowment.property] seed=${SEED} runs=${RUNS} stateful=${RUNS}`);

const G = 'genesis';
const TYPE_BS = ['did:noesis:nous:auto:tb1', 'did:noesis:nous:auto:tb2', 'did:noesis:nous:auto:new'];
const MAX = 2n ** 63n - 1n; // BIGINT column ceiling

/** Boundary-heavy wei amounts: 0, 1, around 2^53, large. */
const wei = (min: bigint): fc.Arbitrary<bigint> => fc.oneof(
    fc.constantFrom(0n, 1n, 2n, 2n ** 53n - 1n, 2n ** 53n, 2n ** 53n + 1n).filter((x) => x >= min),
    fc.bigInt({ min, max: 1_000n }),
    fc.bigInt({ min, max: 2n ** 62n }),
);
const status = fc.constantFrom<TreasuryStatus>('active', 'low_power', 'dormant');

describe('planEndowment (pure)', () => {
    it('P-ENDOW-01: the total is the same after as before, accepted or refused', () => {
        fc.assert(fc.property(wei(0n), wei(0n), wei(1n), (civicBalance, typeBBalance, amount) => {
            const p = planEndowment({ civicBalance, typeBBalance, amount });
            const after = p.ok ? p.civicAfter + p.typeBAfter : civicBalance + typeBBalance;
            expect(after).toBe(civicBalance + typeBBalance);
        }), { seed: SEED, numRuns: RUNS });
    });
    it('P-ENDOW-02: refused exactly when the civic treasury holds less than the amount; never negative', () => {
        fc.assert(fc.property(wei(0n), wei(0n), wei(1n), (civicBalance, typeBBalance, amount) => {
            const p = planEndowment({ civicBalance, typeBBalance, amount });
            expect(p.ok).toBe(civicBalance >= amount);
            if (p.ok) expect(p.civicAfter >= 0n).toBe(true);
        }), { seed: SEED, numRuns: RUNS });
    });
    it('P-ENDOW-03: exact amounts; the Type B is active after', () => {
        fc.assert(fc.property(wei(0n), wei(0n), wei(1n), (civicBalance, typeBBalance, amount) => {
            const p = planEndowment({ civicBalance, typeBBalance, amount });
            if (!p.ok) return;
            expect(p.civicAfter).toBe(civicBalance - amount);
            expect(p.typeBAfter).toBe(typeBBalance + amount);
            expect(p.status).toBe('active');
        }), { seed: SEED, numRuns: RUNS });
    });
    it('a non-positive amount is never planned', () => {
        fc.assert(fc.property(fc.bigInt({ min: -(2n ** 64n), max: 0n }), (amount) => {
            expect(() => planEndowment({ civicBalance: 10n, typeBBalance: 0n, amount })).toThrow('invalid_amount');
        }), { seed: SEED, numRuns: 1_000 });
    });
});

type Step = { typeB: number; amount: bigint; runway: number | undefined };
const stepArb: fc.Arbitrary<Step> = fc.record({
    typeB: fc.nat(TYPE_BS.length - 1), amount: wei(1n), runway: fc.option(fc.integer({ min: 1, max: 60 }), { nil: undefined }),
});
const seedArb = fc.record({
    civic: fc.option(wei(0n), { nil: undefined }), // undefined: the Grid has no civic_treasury row
    tb: fc.tuple(fc.record({ bal: wei(0n), st: status }), fc.record({ bal: wei(0n), st: status })),
});

describe('TypeBTreasuryStore.endow (stateful, real store over the fake database)', () => {
    it('P-ENDOW-01..04 hold after every step of any sequence of endowments', async () => {
        const cov = { accepted: 0, refused: 0, created: 0, wokeDormant: 0, noCivicRow: 0 };
        await fc.assert(fc.asyncProperty(seedArb, fc.array(stepArb, { minLength: 1, maxLength: 12 }), async (seed, steps) => {
            const db = await makeTypeBTreasuryDb();
            if (seed.civic !== undefined) db.seedTreasury(seed.civic);
            seed.tb.forEach((t, i) => db.seedTypeB(TYPE_BS[i]!, { bios_balance: t.bal, status: t.st }));
            const audit = new AuditChain();
            const store = new TypeBTreasuryStore(db.pool, audit);
            const start = db.totalWei();
            const query = (db.pool as unknown as { query: { mock: { calls: unknown[][] } } }).query;
            let tick = 0;
            for (const s of steps) {
                tick++;
                const tb = TYPE_BS[s.typeB]!;
                const civicBefore = db.treasuryOf();
                const rowBefore = db.typeBOf(tb);
                const grantsBefore = audit.query({ eventType: 'treasury.endowment_granted' }).length;
                const callsBefore = query.mock.calls.length;
                // Keep generated amounts inside the BIGINT column and the audit payload's number.
                if ((rowBefore?.bios_balance ?? 0n) + s.amount > MAX || s.amount > BigInt(Number.MAX_SAFE_INTEGER)) continue;
                let r: Awaited<ReturnType<TypeBTreasuryStore['endow']>> | 'refused';
                try {
                    r = await store.endow({ gridName: G, typeBDid: tb, amountWei: s.amount, runwayMonths: s.runway, tick });
                } catch (e) {
                    expect((e as Error).message).toBe('insufficient_treasury_wei');
                    r = 'refused';
                }
                const grantsAfter = audit.query({ eventType: 'treasury.endowment_granted' }).length;
                // P-ENDOW-01
                expect(db.totalWei()).toBe(start);
                expect(db.treasuryOf() >= 0n).toBe(true);
                if (r === 'refused') {
                    // P-ENDOW-02: nothing changes.
                    cov.refused++;
                    if (seed.civic === undefined) cov.noCivicRow++;
                    expect(civicBefore < s.amount).toBe(true);
                    expect(db.treasuryOf()).toBe(civicBefore);
                    expect(db.typeBOf(tb)).toEqual(rowBefore);
                    expect(grantsAfter).toBe(grantsBefore);
                    continue;
                }
                cov.accepted++;
                if (!rowBefore) cov.created++;
                if (rowBefore?.status === 'dormant') cov.wokeDormant++;
                // P-ENDOW-03
                expect(civicBefore >= s.amount).toBe(true);
                expect(db.treasuryOf()).toBe(civicBefore - s.amount);
                expect(r.treasuryBalance).toBe(civicBefore - s.amount);
                const expected = (rowBefore?.bios_balance ?? 0n) + s.amount;
                expect(db.typeBOf(tb)!.bios_balance).toBe(expected);
                expect(r.balance).toBe(expected);
                expect(db.typeBOf(tb)!.status).toBe('active');
                expect(grantsAfter - grantsBefore).toBe(1);
                // P-ENDOW-04: both rows locked, Type B first, before any write.
                const sqls = query.mock.calls.slice(callsBefore).map((c) => String(c[0]).replace(/\s+/g, ' '));
                const lockT = sqls.findIndex((q) => /FROM type_b_treasury .*FOR UPDATE/.test(q));
                const lockC = sqls.findIndex((q) => /FROM civic_treasury .*FOR UPDATE/.test(q));
                const firstWrite = sqls.findIndex((q) => /^\s*(UPDATE|INSERT) /.test(q));
                expect(lockT).toBeGreaterThanOrEqual(0);
                expect(lockC).toBeGreaterThan(lockT);
                expect(firstWrite).toBeGreaterThan(lockC);
            }
        }), { seed: SEED, numRuns: RUNS });
        console.log(`[endowment.property] coverage ${JSON.stringify(cov)}`);
        expect(cov.accepted).toBeGreaterThan(0);
        expect(cov.refused).toBeGreaterThan(0);
        expect(cov.created).toBeGreaterThan(0);
        expect(cov.wokeDormant).toBeGreaterThan(0);
        expect(cov.noCivicRow).toBeGreaterThan(0);
    }, 300_000);
});
