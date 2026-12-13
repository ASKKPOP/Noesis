import { strict as assert } from 'node:assert';
import fc from 'fast-check';
import { it } from 'vitest';
import { review } from '../../src/project-review.js';

const seed = Number(process.env.PBT_SEED ?? 32001);
const numRuns = Number(process.env.PBT_RUNS ?? 1000);
console.info({ seed, numRuns });

it('P-GREV-02 computes the earliest peak independently for each complete UTC weekday set', () => {
    fc.assert(fc.property(fc.integer({ min: -15000, max: 30000 }), fc.boolean(), fc.uuid(),
        fc.array(fc.integer({ min: 0, max: 8 }), { minLength: 336, maxLength: 336 }),
        fc.array(fc.integer({ min: 0, max: 335 }), { maxLength: 4 }),
        (day, isSimulation, revisionId, readings, gaps) => {
            const start = day * 86400000;
            const values = readings.map((v, i) => gaps.includes(i) ? null : v);
            const actual = review({
                revisionId, isSimulation, startUtc: new Date(start).toISOString().replace('.000Z', 'Z'),
                values, series: 'MW', sourceUrl: 'https://example.org/', nextQuestion: '', parentId: null,
            });
            const weeks = [0, 168].map(offset => readings.map((_, i) => i).filter(i =>
                i >= offset && i < offset + 168 && values[i] !== null
                && ![0, 6].includes(new Date(start + i * 3600000).getUTCDay())));
            assert.deepEqual(actual, {
                revisionId, isSimulation, counts: weeks.map(w => w.length),
                peaks: weeks.map(w => w.length === 120 ? w.sort((a, b) => readings[b] - readings[a])[0] : null),
            });
        }), { seed, numRuns });
});
