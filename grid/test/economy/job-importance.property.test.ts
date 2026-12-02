/**
 * P-DEBTWORK-09 — D-MONEY-12 (operator 2026-12-01): a build job is IMPORTANT exactly when it builds
 * or changes energy or safety parts (power plant, radiators, battery banks, switchgear), a
 * government hall (Polis hall, Immigration Center, Treasury, Civic Center), or its budget is above
 * a threshold a Genesis Polis law set; with no such law there is no budget threshold. Everything
 * else — an ordinary civic hall included — is routine.
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { classifyJob, ENERGY_SAFETY_KINDS, GOVERNMENT_HALL_KINDS } from '../../src/economy/job-importance.js';

const SEED = Number(process.env.FC_SEED ?? Date.now() % 2 ** 31);
const RUNS = Number(process.env.FC_RUNS ?? 10_000);
const KINDS = ['power_plant', 'radiator', 'battery_bank', 'switchgear', 'polis_hall', 'immigration_center', 'treasury', 'civic_center', 'civic_hall', 'hall', 'garden', 'power'];
const kind = fc.oneof(fc.constantFrom(...KINDS), fc.string({ maxLength: 12 }));

describe('P-DEBTWORK-09 job importance', () => {
    it(`important iff energy/safety, government hall, or budget above a law-set threshold (seed ${SEED})`, () => {
        console.log(`[P-DEBTWORK-09] seed=${SEED} runs=${RUNS}`);
        fc.assert(fc.property(kind, fc.bigInt({ min: 1n, max: 10n ** 9n }), fc.option(fc.bigInt({ min: 0n, max: 10n ** 9n }), { nil: null }), (k, budget, threshold) => {
            const r = classifyJob({ kind: k, budgetWei: budget, thresholdWei: threshold });
            const expected = ENERGY_SAFETY_KINDS.has(k) || GOVERNMENT_HALL_KINDS.has(k) || (threshold !== null && budget > threshold);
            expect(r.importance).toBe(expected ? 'important' : 'routine');
            expect(r.reason === null).toBe(!expected);
            // No law, no budget rule: a routine kind is routine at any budget.
            if (threshold === null && !ENERGY_SAFETY_KINDS.has(k) && !GOVERNMENT_HALL_KINDS.has(k)) expect(r.importance).toBe('routine');
        }), { seed: SEED, numRuns: RUNS });
    });
    it('the lists are exactly the decision\'s', () => {
        expect([...ENERGY_SAFETY_KINDS].sort()).toEqual(['battery_bank', 'power_plant', 'radiator', 'switchgear']);
        expect([...GOVERNMENT_HALL_KINDS].sort()).toEqual(['civic_center', 'immigration_center', 'polis_hall', 'treasury']);
        expect(classifyJob({ kind: 'civic_hall', budgetWei: 10n ** 12n, thresholdWei: null })).toEqual({ importance: 'routine', reason: null });
        expect(classifyJob({ kind: 'civic_hall', budgetWei: 201n, thresholdWei: 200n })).toEqual({ importance: 'important', reason: 'budget' });
        expect(classifyJob({ kind: 'civic_hall', budgetWei: 200n, thresholdWei: 200n }).importance).toBe('routine');
        expect(classifyJob({ kind: 'treasury', budgetWei: 1n, thresholdWei: null })).toEqual({ importance: 'important', reason: 'government_hall' });
    });
});
