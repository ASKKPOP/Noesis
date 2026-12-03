/**
 * Property tests for the panel's civic facts (civic-facts.ts), generated inputs only, plus the Grid's real Genesis
 * law preset. P-APPMAP-04 — verification/PROPERTIES.md. Seed: FC_SEED, else random; printed on every run.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { explainCondition, explainLaw, parseCensus, parseLaws } from '../civic-facts';
import { GENESIS_CONFIG as GENESIS_PRESET } from '../../../../../grid/src/genesis/presets';
import { LogosEngine } from '../../../../../grid/src/logos/engine';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = 1500;
console.log(`[civic-facts properties] seed=${SEED} runs=${RUNS}`);
const opts = { seed: SEED, numRuns: RUNS };

const leaf = fc.oneof(
    fc.record({ type: fc.constant('compare'), field: fc.constantFrom('action_type', 'ousia_amount', 'weird_field'), op: fc.constantFrom('==', '!=', '>', '<', '>=', '<=', 'contains', 'starts_with'), value: fc.oneof(fc.string({ maxLength: 12 }), fc.integer({ min: -9, max: 9999 }), fc.boolean()) }),
    fc.record({ type: fc.constant('reputation_above'), tier: fc.constantFrom('unverified', 'bronze', 'silver', 'gold', 'platinum') }),
    fc.record({ type: fc.constant('in_region'), region: fc.constantFrom('agora', 'market') }),
    fc.record({ type: fc.constant('has_role'), role: fc.constantFrom('crew', 'police') }),
    fc.constant({ type: 'true' }),
);
const { cond } = fc.letrec((tie) => ({
    cond: fc.oneof({ depthSize: 'small', withCrossShrink: true }, leaf, fc.record({ type: fc.constantFrom('and', 'or'), conditions: fc.array(tie('cond'), { maxLength: 4 }) }), fc.record({ type: fc.constant('not'), condition: tie('cond') })),
}));

describe('P-APPMAP-04: laws are explained as the Grid enforces them', () => {
    it('names every leaf the engine checks, says "or higher" for reputation, and never throws', () => {
        fc.assert(fc.property(cond, (c) => {
            const text = explainCondition(c);
            expect(typeof text).toBe('string');
            expect(text.length).toBeGreaterThan(0);
            const leaves: Record<string, unknown>[] = [];
            const walk = (x: Record<string, unknown>, d: number) => {
                if (d > 6) return;
                if (x.type === 'and' || x.type === 'or') (x.conditions as Record<string, unknown>[]).slice(0, 12).forEach((y) => walk(y, d + 1));
                else if (x.type === 'not') walk(x.condition as Record<string, unknown>, d + 1);
                else leaves.push(x);
            };
            walk(c as Record<string, unknown>, 0);
            for (const l of leaves) {
                if (l.type === 'reputation_above') expect(text).toContain(`${l.tier as string} or higher`);
                if (l.type === 'compare' && typeof l.value === 'number') expect(text).toContain(String(l.value));
                if (l.type === 'in_region') expect(text).toContain(l.region as string);
            }
        }), opts);
        fc.assert(fc.property(fc.anything(), (x) => { expect(typeof explainCondition(x)).toBe('string'); explainLaw(x); parseLaws(x); }), opts);
        let deep: unknown = { type: 'true' };
        for (let i = 0; i < 40; i++) deep = { type: 'not', condition: deep };
        expect(explainCondition(deep)).toContain('nested too deep');
    });

    it('the Genesis laws read as the engine decides them (the trade limit binds bronze-and-up, not newcomers)', () => {
        const laws = parseLaws({ laws: GENESIS_PRESET.laws })!;
        const trade = laws.find((l) => l.title === 'Newcomer Trade Limit')!;
        expect(trade.when).toBe('(the action is “trade” and the Nous’s reputation is bronze or higher and the amount (Ousia) is over 500)');
        expect(trade.then).toBe('it is refused');
        expect(trade.sanction).toBe('a warning');
        const speech = laws.find((l) => l.title === 'Free Speech')!;
        expect(speech.when).toBe('(the action is “speak” and the Nous is in agora)');
        expect(speech.then).toBe('it is allowed');
        // The engine itself agrees: an unverified newcomer's 900-Ousia trade passes this law; a bronze Nous's is refused.
        const engine = new LogosEngine();
        for (const l of GENESIS_PRESET.laws) engine.addLaw(l);
        const trades = (tier: string) => engine.evaluate({ action_type: 'trade', actor_did: 'did:noesis:x', actor_reputation_tier: tier, ousia_amount: 900 });
        expect(trades('unverified').allowed).toBe(true);
        expect(trades('bronze').allowed).toBe(false);
    });

    it('the census takes only non-negative counts and never throws', () => {
        fc.assert(fc.property(fc.anything(), fc.anything(), (m, s) => {
            const c = parseCensus(m, s);
            for (const v of Object.values(c.population ?? {})) expect(v === null || (typeof v === 'number' && v >= 0)).toBe(true);
            if (c.police) expect(c.police.complaints >= 0 && c.police.sanctions >= 0).toBe(true);
        }), opts);
        const n = fc.oneof(fc.integer({ min: -50, max: 50 }), fc.constantFrom(Number.NaN, Infinity, -Infinity, -0.5), fc.constant(undefined), fc.string({ maxLength: 3 }));
        let negatives = 0;
        fc.assert(fc.property(n, n, n, n, n, n, (a, b, c2, d, e, f) => {
            const c = parseCensus({ institutions: { registry: { civic_active: a, nous_active: b }, police: { complaints: c2, sanctions_active: d } }, surfaces: { portal: { approved: e } } }, { nousCount: f });
            if ([a, b, c2, d, e, f].some((v) => typeof v === 'number' && v < 0)) negatives++;
            for (const v of Object.values(c.population ?? {})) expect(v === null || (Number.isFinite(v) && v >= 0)).toBe(true);
            if (c.police) expect(Number.isFinite(c.police.complaints) && c.police.complaints >= 0 && Number.isFinite(c.police.sanctions) && c.police.sanctions >= 0).toBe(true);
        }), opts);
        expect(negatives).toBeGreaterThan(RUNS / 4);
        const real = parseCensus(
            { institutions: { registry: { civic_active: 4, nous_active: 3 }, police: { complaints: 0, sanctions_active: 0 } }, surfaces: { portal: { approved: 4 } } },
            { nousCount: 3 },
        );
        expect(real).toEqual({ population: { citizens: 4, nousRegistered: 3, nousNow: 3, approved: 4 }, police: { complaints: 0, sanctions: 0 } });
    });
});
