import { strict as assert } from 'node:assert';
import fc from 'fast-check';
import { it } from 'vitest';
import { referenceEntry, referencePage } from '../../src/library/genesis-reference.js';

const seed = Number(process.env.PBT_SEED ?? 26121301);
const numRuns = Number(process.env.PBT_RUNS ?? 1000);
console.info({ seed, numRuns });

const referenceId = 'genesis-battery-sources-2026-12-13';
const referenceCategory = 'synthesis';
const text = fc.string({ unit: 'grapheme', maxLength: 100 });
const gridName = fc.oneof(fc.constantFrom('genesis', 'Genesis', 'genesis ', 'other'), text);
const topicWords = fc.constantFrom('BATTERIES', 'Dongguk', 'thin film', 'silicon anodes', 'electrolyte',
    'cathode regeneration', 'direct recycling', 'NCM622', 'KAIST');
const topicalQuery = fc.tuple(topicWords, fc.constantFrom(' ', '-', '   ', ' / '), fc.nat()).map(
    ([topic, separator, suffix]) => `source ${topic.replaceAll(' ', separator)} comparison ${suffix}`,
);
const unrelatedQuery = fc.nat().map(value => `genesis civic rules ${value}`);

it('P-GENREF-01: the stable reference ID resolves only on Genesis', () => {
    const ids = fc.oneof(fc.constantFrom(referenceId, referenceId.toUpperCase(), `${referenceId}/`, ''), text);
    fc.assert(fc.property(gridName, ids, (grid, id) => {
        const entry = referenceEntry(grid, id);
        if (grid === 'genesis' && id === referenceId) {
            assert.equal(entry?.entry_id, referenceId);
            assert.equal(entry?.category, referenceCategory);
            assert.ok(entry?.body.includes('https://'));
        } else {
            assert.equal(entry, undefined);
        }
    }), { seed, numRuns });
});

it('P-GENREF-02: the reading room paginates the combined list without shifting unmatched searches', () => {
    const reference = referenceEntry('genesis', referenceId);
    assert.ok(reference);
    const queries = fc.oneof(
        fc.constantFrom(undefined, 'BATTERY', 'battery', 'research').map(search => ({ search, matches: true })),
        fc.tuple(fc.nat(), fc.nat()).map(([from, length]) => {
            const start = from % reference.title.length;
            return { search: reference.title.slice(start, start + 1 + length % reference.title.length).toUpperCase(), matches: true };
        }),
        topicalQuery.map(search => ({ search, matches: true })),
        unrelatedQuery.map(search => ({ search, matches: false })),
    );
    const categories = fc.oneof(fc.constantFrom(undefined, referenceCategory, 'SYNTHESIS', 'observation'), text);
    const limits = fc.oneof(fc.constantFrom(1, 2, 100), fc.integer({ min: 1, max: 100 }));
    const offsets = fc.oneof(fc.constantFrom(0, 1, 2, 100), fc.nat({ max: 500 }));
    const civicRows = fc.array(fc.string({ unit: 'grapheme', maxLength: 10 }), { maxLength: 100 });

    fc.assert(fc.property(gridName, queries, categories, limits, offsets, civicRows,
        (grid, { search, matches }, category, limit, offset, rows) => {
            const civicIds = rows.map((row, position) => `civic-${position}-${row}`);
            const includesReference = grid === 'genesis' && matches && (!category || category === referenceCategory);
            const combined = includesReference ? [referenceId, ...civicIds] : civicIds;
            const plan = referencePage(grid, search, category, limit, offset);
            assert.ok(plan.limit >= 0 && plan.offset >= 0);
            const selectedCivic = civicIds.slice(plan.offset, plan.offset + plan.limit);
            const actual = plan.entry ? [plan.entry.entry_id, ...selectedCivic] : selectedCivic;
            assert.deepEqual(actual, combined.slice(offset, offset + limit));
            if (plan.entry) assert.ok(!('body' in plan.entry));
            if (!includesReference) {
                assert.deepEqual(plan, { entry: undefined, limit, offset });
            }
        }), {
        seed,
        numRuns,
        // Seed 26121301 shrank the unadjusted offset to one civic row on page two.
        examples: [['genesis', { search: undefined, matches: true }, undefined, 1, 1, ['']]],
    });
});

it('P-GENREF-03: subject words find the packet inside a longer search with punctuation', () => {
    fc.assert(fc.property(topicalQuery, unrelatedQuery, topicWords, (topical, unrelated, topic) => {
        assert.equal(referencePage('genesis', topical, undefined, 1, 0).entry?.entry_id, referenceId);
        assert.equal(referencePage('genesis', unrelated, undefined, 1, 0).entry, undefined);
        const withinWord = `guide x${topic.replaceAll(' ', '')}x reference`;
        assert.equal(referencePage('genesis', withinWord, undefined, 1, 0).entry, undefined);
    }), {
        seed,
        numRuns,
        examples: [['source BATTERIES comparison 0', 'genesis civic rules 0', 'BATTERIES']],
    });
});
