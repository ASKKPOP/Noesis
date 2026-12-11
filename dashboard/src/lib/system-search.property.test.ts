/**
 * P-SEARCH-02 (audit C4): the top bar's search on generated queries. PBT_SEED picks the seed.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { searchSystem } from './system-search';

const SEED = Number(process.env.PBT_SEED ?? 101);
const RUNS = 3000;
console.log(`[system-search] seed=${SEED} runs=${RUNS}`);

const tail = fc.stringMatching(/^[A-Za-z0-9:._-]{1,40}$/);
const personId = tail.map((t) => `did:noesis:human:${t}`);
const otherId = fc.tuple(fc.constantFrom('nous', 'civic', 'system', 'gov'), tail).map(([k, t]) => `did:noesis:${k}:${t}`);
const wallet = fc.stringMatching(/^[0-9a-fA-F]{40}$/).map((h) => `0x${h}`);
const anyQuery = fc.oneof(personId, otherId, wallet, fc.string({ maxLength: 60 }));

describe('P-SEARCH-02', () => {
    it('a person ID opens that person page first; the href decodes back to the ID', () => {
        fc.assert(fc.property(personId, (q) => {
            const [first] = searchSystem(q);
            expect(first.section).toBe('People');
            expect(first.href.startsWith('/system/grid/people/')).toBe(true);
            expect(decodeURIComponent(first.href.slice('/system/grid/people/'.length))).toBe(q);
        }), { seed: SEED, numRuns: RUNS });
    });

    it('only a person ID ever opens a person page', () => {
        fc.assert(fc.property(fc.oneof(otherId, wallet, fc.string({ maxLength: 60 })), (q) => {
            if (/^did:noesis:human:\S+$/i.test(q.trim())) return;
            expect(searchSystem(q, 100).some((h) => h.href.startsWith('/system/grid/people/'))).toBe(false);
        }), { seed: SEED, numRuns: RUNS });
    });

    it('a wallet address searches People with the address', () => {
        fc.assert(fc.property(wallet, (q) => {
            expect(searchSystem(q)).toContainEqual({ label: `Find ${q} in People`, href: `/system/grid/people?q=${q}`, section: 'People' });
        }), { seed: SEED, numRuns: RUNS });
    });

    it('every hit stays inside /system and the limit holds', () => {
        fc.assert(fc.property(anyQuery, fc.integer({ min: 1, max: 12 }), (q, max) => {
            const hits = searchSystem(q, max);
            expect(hits.length).toBeLessThanOrEqual(max);
            for (const h of hits) expect(h.href.startsWith('/system')).toBe(true);
        }), { seed: SEED, numRuns: RUNS });
    });
});
