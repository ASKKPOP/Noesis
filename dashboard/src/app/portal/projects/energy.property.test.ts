import { expect, test } from 'vitest';
import fc from 'fast-check';
import { csv, parseCsv, summarize, example } from './energy';

const seed = Number(process.env.PBT_SEED ?? Date.now() % 2147483647);
const numRuns = Number(process.env.PBT_RUNS ?? 1000);

test('P-GBRD-03 consecutive UTC hours keep their exact values and gaps', () => {
    console.info({ seed, numRuns });
    fc.assert(fc.property(
        fc.integer({ min: 0, max: 30000 }),
        fc.integer({ min: 0, max: 335 }),
        fc.integer({ min: 0, max: 1e9 }),
        fc.boolean(),
        (day, slot, mw, missing) => {
            const startUtc = new Date(day * 86400000).toISOString().replace('.000', '');
            const values: (number | null)[] = Array(336).fill(0);
            values[slot] = missing ? null : mw;
            const text = csv({ startUtc, values });
            expect(parseCsv(text)).toEqual({ startUtc, values });
            const rows = text.split('\n');
            rows[slot + 1] = rows[(slot + 1) % 336 + 1];
            expect(() => parseCsv(rows.join('\n'))).toThrow();
            const { peaks, counts } = summarize(values);
            const w = slot < 168 ? 0 : 1;
            expect(counts[w]).toBe(missing ? 167 : 168);
            expect(peaks[w]).toBe(missing ? null : mw === 0 ? 168 * w : slot);
            expect(peaks[1 - w]).toBe(168 * (1 - w));
        },
    ), { seed, numRuns });
});

test('P-GBRD-03 simulation withholds the apparent 15 UTC peak until 19 UTC is recorded', () => {
    expect(summarize(example(false).values).peaks).toEqual([16, null]);
    expect(summarize(example(true).values).peaks).toEqual([16, 187]);
    const text = csv(example(true));
    for (const bad of ['-1', '1000000001', '=1+1', '0xff', 'Infinity', 'NaN', '1,2']) {
        expect(() => parseCsv(text.replace(/,[0-9]+\n/, ',' + bad + '\n'))).toThrow();
    }
});
