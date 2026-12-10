/**
 * P-NAV-01, P-NAV-02 (verification/PROPERTIES.md) — the Portal's navigation map.
 * Generated inputs, seed printed (FC_SEED to replay).
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
    DESTINATIONS, HELP_TABS, PUBLIC_PREFIXES, activeDestination, activeTab, isPublicPath, isUnder, matchLongest, type Rule,
} from './portal-nav';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = 2000;
console.log(`[portal nav] seed=${SEED} runs=${RUNS}`);

const segment = fc.stringMatching(/^[a-z0-9_\-[\].]{1,8}$/);
const tail = fc.array(segment, { maxLength: 4 }).map((segs) => segs.map((s) => `/${s}`).join(''));
/** Any string glued straight onto a prefix without a "/" first: "/portal/help" + "desk". */
const glued = fc.string({ minLength: 1 }).filter((s) => !s.startsWith('/'));
const anyPath = fc.oneof(fc.string(), tail.map((t) => `/portal${t}`));

const gatedPrefixes = DESTINATIONS.flatMap((d) => [...d.prefixes, ...(d.exact ? [] : [d.href])]);

describe('P-NAV-01 isPublicPath', () => {
    it('a public prefix and everything under it is public', () => {
        fc.assert(fc.property(fc.constantFrom(...PUBLIC_PREFIXES), tail, (p, t) => {
            expect(isPublicPath(p + t)).toBe(true);
        }), { seed: SEED, numRuns: RUNS });
    });
    it('a name that only starts with a public prefix is not public ("/portal/helpdesk")', () => {
        fc.assert(fc.property(fc.constantFrom(...PUBLIC_PREFIXES), glued, (p, g) => {
            const path = p + g;
            const underOther = PUBLIC_PREFIXES.some((q) => q !== p && isUnder(path, q));
            expect(isPublicPath(path)).toBe(underOther);
        }), { seed: SEED, numRuns: RUNS });
    });
    it('every signed-in destination, and /portal itself, stays behind sign-in', () => {
        fc.assert(fc.property(fc.constantFrom(...gatedPrefixes, '/portal'), tail, (p, t) => {
            expect(isPublicPath(p + (p === '/portal' ? '' : t))).toBe(false);
        }), { seed: SEED, numRuns: RUNS });
    });
    it('matches the definition for any string', () => {
        fc.assert(fc.property(anyPath, (path) => {
            const want = PUBLIC_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`));
            expect(isPublicPath(path)).toBe(want);
        }), { seed: SEED, numRuns: RUNS });
    });
});

/** Rule sets with distinct prefixes over a small alphabet, so overlaps are common. */
const smallSeg = fc.constantFrom('a', 'b', 'ab', 'c');
const prefixGen = fc.array(smallSeg, { minLength: 0, maxLength: 3 }).map((s) => `/p${s.map((x) => `/${x}`).join('')}`);
const rulesGen = fc.uniqueArray(fc.tuple(prefixGen, fc.boolean()), { selector: ([p]) => p, maxLength: 6 })
    .map((rs) => rs.map(([prefix, exact], i): Rule<number> => ({ prefix, exact, value: i })));
const pathGen = fc.oneof(prefixGen, fc.tuple(prefixGen, fc.string()).map(([p, s]) => p + s));

describe('P-NAV-02 matchLongest / activeDestination', () => {
    it('returns the longest matching rule, or null when none matches', () => {
        fc.assert(fc.property(rulesGen, pathGen, (rules, path) => {
            const hits = rules.filter((r) => (r.exact ? path === r.prefix : isUnder(path, r.prefix)));
            const got = matchLongest(path, rules);
            if (hits.length === 0) { expect(got).toBeNull(); return; }
            const max = Math.max(...hits.map((r) => r.prefix.length));
            const longest = hits.filter((r) => r.prefix.length === max);
            expect(longest).toHaveLength(1); // distinct prefixes: the longest match is unique
            expect(got).toBe(longest[0].value);
        }), { seed: SEED, numRuns: RUNS });
    });
    it('the result does not depend on the order of the rules', () => {
        fc.assert(fc.property(rulesGen, pathGen, (rules, path) => {
            expect(matchLongest(path, [...rules].reverse())).toBe(matchLongest(path, rules));
        }), { seed: SEED, numRuns: RUNS });
    });
    it('every page under a destination lights that destination', () => {
        const owned = DESTINATIONS.flatMap((d) => d.prefixes.map((p) => [p, d.key] as const));
        fc.assert(fc.property(fc.constantFrom(...owned), tail, ([p, key], t) => {
            expect(activeDestination(p + t)?.key).toBe(key);
        }), { seed: SEED, numRuns: RUNS });
    });
    it('the Grids map lights Grids only at /portal itself; an unknown page lights nothing', () => {
        expect(activeDestination('/portal')?.key).toBe('grids');
        fc.assert(fc.property(segment, tail, (s, t) => {
            const path = `/portal/${s}${t}`;
            const known = gatedPrefixes.some((p) => isUnder(path, p));
            if (!known) expect(activeDestination(path)).toBeNull();
        }), { seed: SEED, numRuns: RUNS });
    });
    it('each tab lights itself, and only itself, on its own page', () => {
        const groups = [...DESTINATIONS.map((d) => d.tabs ?? []), HELP_TABS].filter((g) => g.length > 0);
        for (const tabs of groups) {
            for (const t of tabs) expect(activeTab(t.href, tabs)).toBe(t);
        }
    });
});

// Counterexamples found when each function was broken on purpose (V-6), kept as regressions.
describe('P-NAV regressions', () => {
    it('"/portal/auth " is not under "/portal/auth" (prefix without a segment boundary)', () => {
        expect(isPublicPath('/portal/auth ')).toBe(false);
        expect(isPublicPath('/portal/helpdesk')).toBe(false);
    });
    it('the longer rule wins even when the shorter one comes first', () => {
        const rules: Rule<number>[] = [{ prefix: '/p', exact: false, value: 0 }, { prefix: '/p/c', exact: false, value: 1 }];
        expect(matchLongest('/p/c', rules)).toBe(1);
    });
});
