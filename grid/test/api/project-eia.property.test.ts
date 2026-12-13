import { expect, it } from 'vitest';
import fc from 'fast-check';
import { decideEiaRun, parseEiaSubmission } from '../../src/project-eia.js';

const seed = Number(process.env.NEIA_SEED ?? 30101);
const numRuns = Number(process.env.NEIA_RUNS ?? 1000);
const due = Date.parse('2026-10-03T00:00:00.000Z');
const week = 7 * 86400000;
const parentId = '00000000-0000-4000-8000-000000000001';
const grantId = '00000000-0000-4000-8000-000000000002';
const sourceUrl = 'https://www.eia.gov/electricity/gridmonitor/sixMonthFiles/EIA930_BALANCE_2026_Jul_Dec.csv';

it('P-NEIA-01 advances exactly one current, due and authorized dispatch', () => {
    fc.assert(fc.property(
        fc.boolean(), fc.boolean(), fc.boolean(), fc.boolean(), fc.boolean(), fc.boolean(),
        fc.integer({ min: -3 * week, max: 3 * week }), fc.integer({ min: -10, max: 10 }),
        (hasGrant, enabled, nousMode, matchesDeadline, matchesParent, matchesGrant, delay, dateOrder) => {
            const now = due + delay;
            const nextRun = new Date(due).toISOString();
            const state = { grantId, active: hasGrant, nextRun: enabled ? nextRun : null, endDate: null,
                mode: nousMode ? 'nous_eia' as const : 'saved' as const, revisionId: parentId,
                previousStartUtc: '2026-09-12T00:00:00Z' };
            const input = { grantId: matchesGrant ? grantId : parentId, parentId: matchesParent ? parentId : 'stale',
                nextRun: matchesDeadline ? nextRun : new Date(due - week).toISOString(),
                startUtc: new Date(Date.UTC(2026, 8, 12 + dateOrder)).toISOString().replace('.000Z', 'Z') };
            const result = decideEiaRun(state, input, now);
            if (!hasGrant || !enabled || !nousMode || !matchesDeadline || !matchesParent || !matchesGrant || delay < 0 || dateOrder < 0) {
                expect(result).toBe(null);
                return;
            }
            expect(result).toEqual({ nextRun: new Date(due + (Math.floor(delay / week) + 1) * week).toISOString() });
            expect(decideEiaRun({ ...state, nextRun: result!.nextRun }, input, now)).toBe(null);
        },
    ), { seed, numRuns });
});

it('P-NEIA-01 accepts only the public EIA window fields and preserves raw nulls', () => {
    const valid = { grantId, parentId, nextRun: new Date(due).toISOString(), startUtc: '2026-09-05T00:00:00Z', sourceUrl };
    const slots = fc.array(fc.oneof(fc.integer({ min: 0, max: 10 ** 8 }), fc.constant(null)),
        { minLength: 336, maxLength: 336 });
    fc.assert(fc.property(slots, fc.integer({ min: 0, max: 7 }), (values, branch) => {
        const clean = { ...valid, values };
        const candidates = [clean, { ...clean, sourceUrl: sourceUrl + '?token=secret' },
            { ...clean, sourceUrl: sourceUrl.replace('www.eia.gov', 'eia.example.org') },
            { ...clean, values: [...values.slice(0, 335), -1] },
            { ...clean, startUtc: '2026-10-01T00:00:00Z' },
            { ...clean, startUtc: '2026-09-01T00:01:00Z' },
            { ...clean, nextQuestion: 'inject content' },
            { ...clean, values: Array(336).fill(null) }];
        expect(parseEiaSubmission(candidates[branch], due)).toEqual(branch === 0 ? clean : null);
    }), { seed, numRuns });
});
