/**
 * The wage of a finished Grid build job pays the worker's debts first (operator 2026-12-01).
 *   P-DEBTWORK-02  nothing is created or lost: Σ payments + toWorker = wage.
 *   P-DEBTWORK-03  debts first: oldest first (created tick, then id); only the last payment may
 *                  be partial; the worker receives anything only if every debt is paid in full.
 *   P-DEBTWORK-05  a payment is never negative and never more than the debt it pays.
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { splitWage, compareIouIds, type WageDebt } from '../../src/economy/wage-split.js';

const SEED = Number(process.env.FC_SEED ?? Date.now() % 2 ** 31);
const RUNS = Number(process.env.FC_RUNS ?? 10_000);
const cfg = { seed: SEED, numRuns: RUNS };

const debts = fc.uniqueArray(
    fc.record({
        iouId: fc.integer({ min: 1, max: 999 }).map((n) => `iou:${n}`),
        amountWei: fc.bigInt({ min: 1n, max: 10_000n }),
        createdTick: fc.integer({ min: 0, max: 20 }),
    }),
    { selector: (d) => d.iouId, maxLength: 8 },
);
const wage = fc.bigInt({ min: 0n, max: 60_000n });

const ordered = (ds: readonly WageDebt[]) =>
    [...ds].sort((a, b) => a.createdTick - b.createdTick || compareIouIds(a.iouId, b.iouId));

describe('splitWage', () => {
    it(`P-DEBTWORK-02 conserves the wage (seed ${SEED})`, () => {
        console.log(`[P-DEBTWORK-02/03/05] seed=${SEED} runs=${RUNS}`);
        fc.assert(fc.property(wage, debts, (w, ds) => {
            const r = splitWage(w, ds);
            expect(r.payments.reduce((s, p) => s + p.amountWei, 0n) + r.toWorkerWei).toBe(w);
            expect(r.toWorkerWei >= 0n).toBe(true);
        }), cfg);
    });

    it('P-DEBTWORK-03 pays debts first, oldest first, only the last in part', () => {
        fc.assert(fc.property(wage, debts, (w, ds) => {
            const r = splitWage(w, ds);
            const order = ordered(ds);
            r.payments.forEach((p, i) => {
                expect(p.iouId).toBe(order[i]!.iouId);
                if (i < r.payments.length - 1) expect(p.amountWei).toBe(order[i]!.amountWei);
            });
            const total = ds.reduce((s, d) => s + d.amountWei, 0n);
            if (r.toWorkerWei > 0n) {
                expect(r.payments.length).toBe(ds.length);
                r.payments.forEach((p, i) => expect(p.amountWei).toBe(order[i]!.amountWei));
            }
            // Never leaves the wage unspent while a debt is unpaid.
            expect(r.toWorkerWei).toBe(w > total ? w - total : 0n);
        }), cfg);
    });

    it('P-DEBTWORK-05 each payment is in (0, debt]', () => {
        fc.assert(fc.property(wage, debts, (w, ds) => {
            const byId = new Map(ds.map((d) => [d.iouId, d.amountWei]));
            for (const p of splitWage(w, ds).payments) {
                expect(p.amountWei > 0n).toBe(true);
                expect(p.amountWei <= byId.get(p.iouId)!).toBe(true);
            }
        }), cfg);
    });

    it('examples', () => {
        const ds: WageDebt[] = [
            { iouId: 'iou:2', amountWei: 30n, createdTick: 5 },
            { iouId: 'iou:1', amountWei: 50n, createdTick: 5 },
            { iouId: 'iou:9', amountWei: 10n, createdTick: 1 },
        ];
        expect(splitWage(70n, ds)).toEqual({
            payments: [{ iouId: 'iou:9', amountWei: 10n }, { iouId: 'iou:1', amountWei: 50n }, { iouId: 'iou:2', amountWei: 10n }],
            toWorkerWei: 0n,
        });
        expect(splitWage(100n, ds).toWorkerWei).toBe(10n);
        expect(splitWage(0n, ds)).toEqual({ payments: [], toWorkerWei: 0n });
        // same tick: by number, iou:9 before iou:12 (not as text)
        expect(splitWage(5n, [{ iouId: 'iou:12', amountWei: 5n, createdTick: 1 }, { iouId: 'iou:9', amountWei: 5n, createdTick: 1 }]).payments)
            .toEqual([{ iouId: 'iou:9', amountWei: 5n }]);
    });
});
