import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { acceptReceipt, applyReceipt } from '../../../scripts/simulation/nous-simulation-core.mjs';
import { runReportSimulation, scenarios } from '../../../scripts/simulation/nous-report-simulation.mjs';

const runs = Number(process.env.PBT_RUNS ?? 1_000);
const seed = Number(process.env.PBT_SEED ?? 121325);
const settings = { numRuns: runs, seed };
console.info('Nous report simulation property tests', settings);

const nonempty = fc.string({ minLength: 1, maxLength: 12 });
const anchor = fc.record({ grid: nonempty, id: nonempty, version: fc.nat(100_000) });

describe('Nous autonomy report simulations', () => {
    it('P-REPORTSIM-01: matches only receipts for the same Grid, card, and successor', () => {
        fc.assert(fc.property(anchor, fc.constantFrom('exact', 'grid', 'id', 'old', 'ahead'), (action, kind) => {
            const receipt = { ...action, version: action.version + 1 };
            if (kind === 'grid') receipt.grid += '-other';
            if (kind === 'id') receipt.id += '-other';
            if (kind === 'old') receipt.version = action.version;
            if (kind === 'ahead') receipt.version += 1;
            expect(acceptReceipt(action, receipt)).toBe(kind === 'exact');
        }), { ...settings, examples: [[{ grid: ' ', id: ' ', version: 0 }, 'grid']] });
        const limit = { grid: 'genesis', id: 'work', version: Number.MAX_SAFE_INTEGER };
        expect(acceptReceipt(limit, { ...limit, version: limit.version + 1 })).toBe(false);
        expect(acceptReceipt({ ...limit, version: -1 }, { ...limit, version: 0 })).toBe(false);
    });

    it('P-REPORTSIM-02: rejects any out-of-order receipt and makes retries idempotent', () => {
        const attempts = fc.array(fc.constantFrom('good', 'replay', 'other-grid', 'other-card', 'ahead'), { minLength: 2, maxLength: 40 });
        fc.assert(fc.property(anchor, attempts, (start, sequence) => {
            let state = start;
            let expected = start.version;
            for (const attempt of sequence) {
                const receipt = { grid: start.grid, id: start.id, version: expected + 1 };
                if (attempt === 'replay') receipt.version = expected;
                if (attempt === 'other-grid') receipt.grid += '-other';
                if (attempt === 'other-card') receipt.id += '-other';
                if (attempt === 'ahead') receipt.version += 1;
                const next = applyReceipt(state, receipt);
                if (attempt === 'good') expected += 1;
                else expect(next).toBe(state);
                expect(next).toEqual({ ...start, version: expected });
                expect(applyReceipt(next, receipt)).toBe(next);
                state = next;
            }
        }), settings);
    });

    it('keeps the published companion reproducible from its fixture modules', () => {
        const generator = fileURLToPath(new URL('../../../scripts/simulation/build-nous-simulation.mjs', import.meta.url));
        expect(execFileSync(process.execPath, [generator, '--check'], { encoding: 'utf8' })).toContain('up to date');
    });

    it('runs both paths for all report sections with generated seeds', () => {
        const report = readFileSync(new URL('../../../docs/reports/nous-goal-autonomy-2026-12-11.html', import.meta.url), 'utf8');
        const ids = [...report.matchAll(/<section\b[^>]*\bid="([^"]+)"/g)].map(match => match[1]);
        expect(scenarios.map(scenario => scenario.id)).toEqual(ids);
        expect(new Set(ids).size).toBe(25);
        fc.assert(fc.property(fc.nat(10_000), value => {
            const result = runReportSimulation(value);
            expect(result.passed).toBe(true);
            expect(result.variantCount).toBe(50);
            for (const scenario of result.runs) {
                expect(scenario.variants.map(variant => variant.adverse)).toEqual([false, true]);
                for (const variant of scenario.variants) {
                    expect(variant.events.length).toBeGreaterThan(0);
                    expect(variant.checks.length).toBeGreaterThan(0);
                }
            }
        }), settings);
    });
});
