import { strict as assert } from 'node:assert';
import fc from 'fast-check';
import { it } from 'vitest';
import { canRead, changeReaders, makeRevision, parseSave, type Board } from '../../src/project-boards.js';

const seed = Number(process.env.PBT_SEED ?? Date.now() % 2147483647);
const numRuns = Number(process.env.PBT_RUNS ?? 1000);
console.info({ seed, numRuns });

const owner = 'did:noesis:human:one';
const reader = 'did:noesis:human:two';
const nous = 'did:noesis:nous:example';
const board: Board = { ownerDid: owner, nousDid: nous, id: 'id', readers: [], revisionId: 'first', savedAt: '' };
const input = {
    series: 'MW', values: Array<number | null>(336).fill(0), sourceUrl: 'https://example.org/power',
    startUtc: '2024-01-01T00:00:00Z', nextQuestion: '', isSimulation: true, nousDid: nous, parentId: null,
};
const actor = fc.constantFrom(owner, reader, nous, 'did:noesis:human:ONE', '', 'did:noesis:nous:other');

it('P-GBRD-01: only the creator changes readers, each next read checks current authority', () => {
    fc.assert(fc.property(fc.array(fc.tuple(actor, fc.boolean(), fc.boolean()), { maxLength: 40 }), steps => {
        let state = board;
        let granted = false;
        for (const [did, grant, bound] of steps) {
            const readers = changeReaders(state, did, reader, grant);
            assert.equal(readers !== null, did === owner);
            if (did === owner) granted = grant;
            if (readers) state = { ...state, readers };
            assert.equal(canRead(state, owner, false), true);
            assert.equal(canRead(state, reader, false), granted);
            assert.equal(canRead(state, nous, bound), bound);
            assert.equal(canRead(state, 'did:noesis:human:ONE', true), false);
            assert.equal(canRead({ ...state, nousDid: '' }, '', true), false);
        }
    }), { seed, numRuns });
});

it('P-GBRD-02: appends need the owner and current parent, retain every previous revision', () => {
    fc.assert(fc.property(fc.array(fc.tuple(fc.boolean(), fc.boolean()), { maxLength: 15 }), steps => {
        let head = board;
        const history: { parentId: string | null; revisionId: string }[] = [];
        const hashes = new Set<string>();
        for (const [fresh, mine] of steps) {
            const parentId = fresh ? head.revisionId : 'obsolete';
            const result = makeRevision(head, mine ? owner : reader, { ...input, parentId, id: head.id });
            if (!mine || !fresh) {
                assert.equal(result, !mine ? 'board_not_found' : 'stale_parent');
                continue;
            }
            assert.ok(typeof result !== 'string');
            assert.equal(result.parentId, head.revisionId);
            assert.ok(!hashes.has(result.hash));
            hashes.add(result.hash);
            history.push(result);
            head = { ...head, revisionId: result.revisionId };
        }
        history.forEach((revision, i) => assert.equal(revision.parentId, history[i - 1]?.revisionId ?? 'first'));
    }), { seed, numRuns });
});

it('P-GBRD-03: exact UTC weeks, first tied peak, explicit simulation and no inferred hours', () => {
    fc.assert(fc.property(
        fc.array(fc.constantFrom(0, 1, 1e9, 12.25, 5), { minLength: 336, maxLength: 336 }),
        fc.array(fc.integer({ min: 0, max: 335 }), { maxLength: 5 }), fc.boolean(), fc.string({ maxLength: 100 }),
        fc.constantFrom(-1, 1e9 + 1, NaN, Infinity, '1', {}, false),
        fc.constantFrom('http://site.org', 'https://localhost', 'https://127.0.0.1', 'https://x@y.org', 'javascript:foo()'),
        (raw, gaps, isSimulation, text, bad, sourceUrl) => {
            const values = raw.map((v, i) => gaps.includes(i) ? null : v);
            const save = parseSave({ ...input, values, isSimulation, nextQuestion: text });
            assert.ok(save);
            const revision = makeRevision(null, owner, save);
            assert.ok(typeof revision !== 'string');
            assert.deepEqual(revision.values, values);
            assert.equal(revision.isSimulation, isSimulation);
            for (const w of [0, 1]) {
                const week = values.slice(w * 168, (w + 1) * 168).filter(v => v !== null);
                assert.equal(revision.counts[w], week.length);
                const peak = week.reduce((best, value, i) => value > week[best] ? i : best, 0);
                assert.equal(revision.peaks[w], week.length === 168 ? 168 * w + peak : null);
            }
            assert.equal(parseSave({ ...input, sourceUrl }), null);
            assert.equal(parseSave({ ...input, values: [bad, ...values.slice(1)] }), null);
            assert.equal(parseSave({ ...input, values: values.slice(1) }), null);
            assert.equal(parseSave({ ...input, startUtc: '2024-02-31T00:00:00Z' }), null);
            assert.equal(parseSave({ ...input, isSimulation: undefined }), null);
        }), { seed, numRuns });
});
