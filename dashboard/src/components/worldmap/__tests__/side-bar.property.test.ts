/**
 * P-MAPBAR-01: the map side panel's bar. Each share is between 0 and 1; a value that is not a
 * finite number above 0 is worth nothing; when anything is above 0 the shares add up to 1, else
 * they are all 0. Generated inputs (fast-check); MAPBAR_SEED repeats a run, the seed is printed.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { colour, percent, shares, PALETTE } from '../side-bar';

const seed = Number(process.env.MAPBAR_SEED ?? Date.now() % 2 ** 31);
const runs = Number(process.env.MAPBAR_RUNS ?? 1000);
const value = fc.oneof(fc.double({ noNaN: false }), fc.constantFrom(Number.MAX_VALUE, 1.7e308, 5e307), fc.integer({ min: -5, max: 1_000 }), fc.constantFrom(0, NaN, Infinity, -Infinity));

describe('P-MAPBAR-01 shares', () => {
    it('are each in [0, 1], add up to 1 when anything counts, else all 0', () => {
        console.log(`[P-MAPBAR-01] seed=${seed} runs=${runs}`);
        fc.assert(fc.property(fc.array(value, { maxLength: 12 }), (vs) => {
            const s = shares(vs);
            expect(s).toHaveLength(vs.length);
            vs.forEach((v, i) => {
                expect(s[i]).toBeGreaterThanOrEqual(0);
                expect(s[i]).toBeLessThanOrEqual(1);
                if (!(Number.isFinite(v) && v > 0)) expect(s[i]).toBe(0);
            });
            const total = s.reduce((a, b) => a + b, 0);
            if (vs.some((v) => Number.isFinite(v) && v > 0)) expect(Math.abs(total - 1)).toBeLessThan(1e-9);
            else expect(total).toBe(0);
        }), { seed, numRuns: runs });
    });

    it('colours repeat the palette for any index, never undefined', () => {
        fc.assert(fc.property(fc.integer({ min: -1_000_000, max: 1_000_000 }), (i) => {
            expect(PALETTE).toContain(colour(i));
        }), { seed, numRuns: runs });
    });

    it('regression: values near the float limit still add up to 1 (they once summed to Infinity)', () => {
        const s = shares([Number.MAX_VALUE, Number.MAX_VALUE, 1]);
        expect(Math.abs(s.reduce((a, b) => a + b, 0) - 1)).toBeLessThan(1e-9);
        expect(s[0]).toBeCloseTo(0.5);
    });

    it('percent shows one decimal', () => {
        expect(percent(0.6721)).toBe('67.2%');
        expect(percent(0)).toBe('0.0%');
        expect(percent(1)).toBe('100.0%');
    });
});
