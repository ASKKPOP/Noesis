/**
 * P-SYSGRID-01..02 (verification/PROPERTIES.md): which operator actions the Grid pages offer.
 * The Grid's own thresholds are read from the route files themselves (`if (tier < N)`), so this
 * checks `canAct` against the code the Grid runs, not against a copy. Generated inputs, seed printed (FC_SEED).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ACTION_MIN_TIER, canAct, type GridAction } from './grid-actions';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = 10_000;
console.log(`[grid actions] seed=${SEED} runs=${RUNS}`);

const OPERATOR = join(__dirname, '..', '..', '..', 'grid', 'src', 'api', 'operator');
const ROUTE_FILE: Record<GridAction, string> = {
    clock: 'clock-pause-resume.ts',
    visibility: 'grid-visibility.ts',
    memory_query: 'memory-query.ts',
    replay_export: 'export-replay.ts',
};

/** Every `tier < N` refusal in a route file; one threshold per file (both clock routes share it). */
function routeThreshold(action: GridAction): number {
    const src = readFileSync(join(OPERATOR, ROUTE_FILE[action]), 'utf8');
    const found = new Set([...src.matchAll(/if \(tier < (\d)\)/g)].map((m) => Number(m[1])));
    expect(found.size, `${ROUTE_FILE[action]} has one tier check`).toBe(1);
    return [...found][0];
}

const THRESHOLD = Object.fromEntries((Object.keys(ROUTE_FILE) as GridAction[]).map((a) => [a, routeThreshold(a)])) as Record<GridAction, number>;

/** The Grid's answer for a grant of `tier`: the operator gate admits a whole tier 1..5, then the route's own check. */
const serverAccepts = (tier: number, a: GridAction) => Number.isInteger(tier) && tier >= 1 && tier <= 5 && !(tier < THRESHOLD[a]);

const action = fc.constantFrom<GridAction>('clock', 'visibility', 'memory_query', 'replay_export');
const tier = fc.oneof(
    fc.integer({ min: -2, max: 8 }),
    fc.constantFrom(0, 1, 2, 3, 4, 5, 6, -1, 1.5, 4.999, 5.0001, Number.NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER, -0),
    fc.double({ noNaN: false }),
);
const me = fc.oneof(tier.map((t) => ({ tier: t })), fc.constant(null), fc.constant(undefined));

describe('P-SYSGRID-01: an action is offered exactly when the Grid accepts it for that tier', () => {
    it('the table is the routes\' own thresholds', () => {
        expect(THRESHOLD).toEqual(ACTION_MIN_TIER);
    });

    it('canAct ⇔ the Grid would accept (generated tiers, missing user included)', () => {
        fc.assert(fc.property(me, action, (m, a) => {
            expect(canAct(m, a)).toBe(m ? serverAccepts(m.tier, a) : false);
        }), { seed: SEED, numRuns: RUNS });
    });

    it('an H1 observer is offered nothing; H5 everything', () => {
        fc.assert(fc.property(action, (a) => {
            expect(canAct({ tier: 1 }, a)).toBe(false);
            expect(canAct({ tier: 5 }, a)).toBe(true);
        }), { seed: SEED, numRuns: 1_000 });
    });
});

describe('P-SYSGRID-02: a higher tier never loses an action', () => {
    it('monotone over 1..5', () => {
        fc.assert(fc.property(fc.integer({ min: 1, max: 5 }), fc.integer({ min: 1, max: 5 }), action, (a, b, act) => {
            const [lo, hi] = a <= b ? [a, b] : [b, a];
            if (canAct({ tier: lo }, act)) expect(canAct({ tier: hi }, act)).toBe(true);
        }), { seed: SEED, numRuns: RUNS });
    });
});
