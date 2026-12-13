import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseDemand, selectDemand } from '../../src/research/eia-demand.js';

const seed = Number(process.env.PBT_SEED ?? 33601);
const numRuns = Number(process.env.PBT_RUNS ?? 1000);
console.info({ seed, numRuns });
const hour = 3600000;
const day = 24 * hour;
const header = '"Balancing Authority","UTC Time at End of Hour","Demand (MW)","Demand (MW) (Imputed)"';

async function* lines(...rows: string[]) {
    yield header;
    yield* rows;
}

function timestamp(ms: number) {
    const d = new Date(ms);
    const h = d.getUTCHours();
    return `${d.toISOString().slice(5, 10).replace('-', '/')}/${d.getUTCFullYear()} ${h % 12 || 12}:00:00 ${h < 12 ? 'AM' : 'PM'}`;
}

describe('P-EIA-01 public demand import', () => {
    it('preserves UTC labels and raw CISO readings, including gaps', async () => {
        await fc.assert(fc.asyncProperty(
            fc.integer({ min: 18000, max: 25000 }), fc.integer({ min: 0, max: 23 }),
            fc.array(fc.option(fc.integer({ min: 0, max: 200000 }), { nil: null }), { minLength: 336, maxLength: 336 }),
            async (date, anchorHour, values) => {
                const start = date * day;
                const end = start + 14 * day;
                const observed = values.flatMap((v, i) => v === null && i % 2 === 0
                    ? []
                    : [`CISO,"${timestamp(start + i * hour)}",${v ?? ''},777`]);
                const readings = await parseDemand(lines(
                    `CISO,${timestamp(end + day * 2)},123,123`,
                    `CISO,${timestamp(end + anchorHour * hour)},404,404`,
                    `CISO,${timestamp(end + day + hour)},,123`,
                    `PJM,${timestamp(end + day + hour)},909,909`,
                    ...observed.reverse(),
                ));
                const window = selectDemand(readings, end + day + 2 * hour);
                expect(window).toEqual(values.every(v => v === null) ? null : {
                    startUtc: new Date(start).toISOString().replace('.000Z', 'Z'), values,
                });
            },
        ), { seed, numRuns });
    });

    it('accepts identical duplicates and rejects conflicting observations', async () => {
        await fc.assert(fc.asyncProperty(
            fc.integer({ min: 1, max: 50000 }),
            async mw => {
                const row = 'CISO,12/09/2026 12:00:00 AM,';
                expect(await parseDemand(lines(row + mw, row + mw))).toEqual(new Map([[Date.UTC(2026, 11, 9), mw]]));
                await expect(parseDemand(lines(row + mw, row + (mw + 1)))).rejects.toThrow();
            },
        ), { seed, numRuns });
    });

    it.each(['02/29/2026 1:00:00 AM', '12/09/2026 13:00:00 AM', '12/09/2026 1:30:00 PM'])(
        'rejects invalid or off-hour timestamp %s', async invalid => {
            await expect(parseDemand(lines(`CISO,${invalid},12,`))).rejects.toThrow();
        },
    );
});
