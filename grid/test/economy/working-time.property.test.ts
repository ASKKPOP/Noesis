/**
 * P-DEBTWORK-08 — working time is paid (operator 2026-12-01): rate × hours worked (from taking the
 * job to saying it is built, real seconds, rounded down to whole wei), never more than the cap;
 * never negative; more time never pays less; with no rate the whole cap is the pay.
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { workingTimePay } from '../../src/economy/working-time.js';

const SEED = Number(process.env.FC_SEED ?? Date.now() % 2 ** 31);
const RUNS = Number(process.env.FC_RUNS ?? 10_000);
const cfg = { seed: SEED, numRuns: RUNS };
const rate = fc.bigInt({ min: 1n, max: 1_000_000n });
const cap = fc.bigInt({ min: 1n, max: 10n ** 12n });
const t = fc.integer({ min: 0, max: 2_000_000_000 });

describe('P-DEBTWORK-08 working-time pay', () => {
    it(`rate × hours, rounded down, capped (seed ${SEED})`, () => {
        console.log(`[P-DEBTWORK-08] seed=${SEED} runs=${RUNS}`);
        fc.assert(fc.property(rate, cap, t, fc.integer({ min: 0, max: 10_000_000 }), (r, c, start, secs) => {
            const pay = workingTimePay({ rateWeiPerHour: r, capWei: c, takenAtS: start, builtAtS: start + secs });
            const raw = (r * BigInt(secs)) / 3600n;
            expect(pay).toBe(raw < c ? raw : c);
            expect(pay >= 0n && pay <= c).toBe(true);
        }), cfg);
    });
    it('more time never pays less; built before taken pays 0', () => {
        fc.assert(fc.property(rate, cap, t, fc.nat(1_000_000), fc.nat(1_000_000), (r, c, start, a, b) => {
            const [lo, hi] = a <= b ? [a, b] : [b, a];
            const p = (s: number) => workingTimePay({ rateWeiPerHour: r, capWei: c, takenAtS: start, builtAtS: start + s });
            expect(p(lo) <= p(hi)).toBe(true);
            expect(workingTimePay({ rateWeiPerHour: r, capWei: c, takenAtS: start + 10, builtAtS: start })).toBe(0n);
        }), cfg);
    });
    it('no rate: the whole cap; examples', () => {
        expect(workingTimePay({ rateWeiPerHour: null, capWei: 200n, takenAtS: 0, builtAtS: 0 })).toBe(200n);
        expect(workingTimePay({ rateWeiPerHour: 20n, capWei: 200n, takenAtS: 0, builtAtS: 3 * 3600 })).toBe(60n);
        expect(workingTimePay({ rateWeiPerHour: 20n, capWei: 200n, takenAtS: 0, builtAtS: 30 * 3600 })).toBe(200n);
        expect(workingTimePay({ rateWeiPerHour: 20n, capWei: 200n, takenAtS: 0, builtAtS: 179 })).toBe(0n);
        expect(workingTimePay({ rateWeiPerHour: 20n, capWei: 200n, takenAtS: null, builtAtS: 100 })).toBe(0n);
    });
});
