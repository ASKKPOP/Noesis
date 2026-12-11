/**
 * P-SYSGRID-05 (verification/PROPERTIES.md): URL ?q synchronization on Grid oversight list pages
 * (`initListQuery`, `syncListUrlQuery`, `applyListSearch`, `setListOffset` in `grid-oversight.ts`,
 * plus round-trip from `searchSystem` in `system-search.ts`). Generated inputs, seed printed (PBT_SEED / FC_SEED).
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
    applyListSearch, initListQuery, oversightPath, setListOffset, syncListUrlQuery,
} from './grid-oversight';
import { searchSystem } from './system-search';

const rawSeed = process.env.PBT_SEED ?? process.env.FC_SEED;
const SEED = rawSeed ? Number(rawSeed) : Math.floor(Math.random() * 2 ** 31);
const RUNS = process.env.PBT_RUNS ? Number(process.env.PBT_RUNS) : 2_000;
console.log(`[list-query] seed=${SEED} runs=${RUNS}`);

const rawQuery = fc.oneof(
    fc.string({ maxLength: 40 }),
    fc.constantFrom('', '   ', 'did:noesis:hermes', '  did:noesis:sophia  ', 'did:civic:noesis:a+b&c=1'),
);

type Op =
    | { kind: 'url'; urlQ: string }
    | { kind: 'search'; next: string }
    | { kind: 'page'; offset: number };

const opArb: fc.Arbitrary<Op> = fc.oneof(
    fc.record({ kind: fc.constant('url' as const), urlQ: rawQuery }),
    fc.record({ kind: fc.constant('search' as const), next: rawQuery }),
    fc.record({
        kind: fc.constant('page' as const),
        offset: fc.oneof(fc.integer({ min: -50, max: 500 }), fc.constantFrom(0, 50, 100, -1, Number.NaN, Infinity)),
    }),
);

describe('P-SYSGRID-05 list query URL sync properties', () => {
    it('stateful sequence: init, URL sync, manual search, and paging preserve all invariants', () => {
        fc.assert(
            fc.property(rawQuery, fc.array(opArb, { maxLength: 20 }), (initialUrl, ops) => {
                let state = initListQuery(initialUrl);
                expect(state.q).toBe(initialUrl.trim());
                expect(state.offset).toBe(0);
                expect(state.syncedUrlQ).toBe(initialUrl.trim());

                for (const op of ops) {
                    const prev = state;
                    if (op.kind === 'url') {
                        state = syncListUrlQuery(prev, op.urlQ);
                        const trimmed = op.urlQ.trim();
                        if (trimmed === prev.syncedUrlQ) {
                            expect(state).toBe(prev);
                        } else {
                            expect(state.q).toBe(trimmed);
                            expect(state.offset).toBe(0);
                            expect(state.syncedUrlQ).toBe(trimmed);
                        }
                    } else if (op.kind === 'search') {
                        state = applyListSearch(prev, op.next);
                        expect(state.q).toBe(op.next.trim());
                        expect(state.offset).toBe(0);
                        expect(state.syncedUrlQ).toBe(prev.syncedUrlQ);
                    } else {
                        state = setListOffset(prev, op.offset);
                        expect(state.q).toBe(prev.q);
                        expect(state.syncedUrlQ).toBe(prev.syncedUrlQ);
                        expect(state.offset).toBeGreaterThanOrEqual(0);
                        expect(Number.isInteger(state.offset)).toBe(true);
                    }
                    // oversightPath reflects the active query and offset
                    const path = oversightPath('nous', { q: state.q, offset: state.offset });
                    const parsed = new URL(path, 'https://system.noesiis.com');
                    expect(parsed.searchParams.get('offset')).toBe(String(state.offset));
                    expect(parsed.searchParams.get('q') ?? '').toBe(state.q);
                }
            }),
            { seed: SEED, numRuns: RUNS },
        );
    });

    it('top-bar DID search round-trips through /system/grid/nous?q=... into initListQuery and syncListUrlQuery', () => {
        const nonSpaceSuffix = fc.stringMatching(/^[^\s]{1,32}$/);
        fc.assert(
            fc.property(
                fc.constantFrom('did:', 'DID:', 'Did:'),
                nonSpaceSuffix,
                fc.constantFrom('', ' ', '  '),
                fc.constantFrom('', ' ', '  '),
                (prefix, suffix, padL, padR) => {
                    const query = `${padL}${prefix}${suffix}${padR}`;
                    const trimmed = query.trim();
                    const hits = searchSystem(query);
                    const idHit = hits.find((h) => h.section === 'Nous' && h.href.startsWith('/system/grid/nous?q='));
                    expect(idHit).toBeDefined();
                    const url = new URL(idHit!.href, 'https://system.noesiis.com');
                    expect(url.pathname).toBe('/system/grid/nous');
                    const decodedQ = url.searchParams.get('q');
                    expect(decodedQ).toBe(trimmed);

                    const fromInit = initListQuery(decodedQ);
                    expect(fromInit.q).toBe(trimmed);
                    expect(fromInit.offset).toBe(0);

                    const prev = setListOffset(initListQuery(''), 50);
                    const fromSync = syncListUrlQuery(prev, decodedQ);
                    expect(fromSync.q).toBe(trimmed);
                    expect(fromSync.offset).toBe(0);
                },
            ),
            { seed: SEED, numRuns: RUNS },
        );
    });
});
