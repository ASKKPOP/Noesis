/**
 * Property tests for which Grid the crew view's camera goes to (crew-grids.ts), generated inputs only.
 * P-CREWGRIDS-01 — verification/PROPERTIES.md. Seed: FC_SEED, else random; printed. Cases: PBT_RUNS, else 1000.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { aimAfter, CREW_GRIDS, formingText, gridTarget, type CrewGrid } from '@/components/worldmap/crew-grids';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = process.env.PBT_RUNS ? Number(process.env.PBT_RUNS) : 1000;
console.log(`[crew-grids properties] seed=${SEED} runs=${RUNS}`);
const opts = { seed: SEED, numRuns: RUNS };

const grid = fc.constantFrom<CrewGrid>(...CREW_GRIDS);
/** Real names, near misses, other camera names, and anything at all. */
const input = fc.oneof(
    grid,
    fc.constantFrom('Moon', 'MARS', ' moon', 'mars ', 'venus', 'earth', 'overview', 'spine', 'wing', '', 'constructor', '__proto__', 'toString'),
    fc.string(),
    fc.anything(),
);

describe('crew grids', () => {
    it('P-CREWGRIDS-01: a target is only ever Genesis, Moon or Mars, each from its own name; any other input leaves the camera where it is', () => {
        fc.assert(
            fc.property(grid, input, (cur, x) => {
                const next = aimAfter(cur, x);
                expect(CREW_GRIDS).toContain(next);
                if (x === 'genesis' || x === 'moon' || x === 'mars') expect(next).toBe(x);
                else { expect(next).toBe(cur); expect(gridTarget(x)).toBeNull(); }
            }),
            opts,
        );
    });

    it('P-CREWGRIDS-01: any sequence of inputs ends on the last valid name, or where it started', () => {
        fc.assert(
            fc.property(grid, fc.array(input, { maxLength: 20 }), (start, xs) => {
                const end = xs.reduce<CrewGrid>(aimAfter, start);
                const valid = xs.filter((x) => gridTarget(x) !== null);
                expect(end).toBe(valid.length ? valid[valid.length - 1] : start);
            }),
            opts,
        );
    });

    it('the panel never says a forming Grid is built', () => {
        expect(formingText('genesis')).toBeNull();
        for (const g of ['moon', 'mars'] as const) {
            const t = formingText(g)!;
            expect(t).toMatch(/awaiting charter/);
            expect(t).toMatch(/nothing is built/);
            expect(t.replace('nothing is built', '')).not.toMatch(/built|for sale|parcel|owner/i);
        }
        expect(formingText('moon')).toBe('Moon Grid — empty, awaiting charter. No Polis yet; nothing is built.');
    });
});
