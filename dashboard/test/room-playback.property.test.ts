import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import fc from 'fast-check';
import { it } from 'vitest';

type Walk = { distance: number; metres: number; running: boolean };
type Action = { type: string; metres?: unknown };
const source = readFileSync(resolve(__dirname, '../../docs/grids/room-playback.js'), 'utf8');
const walk: (state: Walk, action: Action) => Walk = new Function(source + '\nreturn roomWalk;')();
const opts = { seed: Number(process.env.PBT_SEED ?? Math.floor(Math.random() * 2 ** 31)), numRuns: Number(process.env.PBT_RUNS ?? 1000) };
console.log('[room playback]', opts);

const length = fc.oneof(fc.integer({ min: -1, max: 256 }).map(n => n / 8), fc.double(),
    fc.constantFrom(0, -1, 1, Number.MAX_VALUE, Number.MIN_VALUE, NaN, Infinity, -Infinity, '1', null, undefined));
const actions = fc.array(fc.record({
    type: fc.constantFrom('select', 'play', 'tick', 'tick', 'pause', 'clear', 'other'),
    metres: length,
}), { maxLength: 64, size: 'max' });

it('P-ROOM-03: only running ticks advance, arrival stops, and selection and clear discard progress', () => {
    fc.assert(fc.property(fc.integer({ min: 1, max: 1000 }), actions, (initial, events) => {
        let state: Walk = { distance: 0, metres: 0, running: false };
        const steps: Action[] = [{ type: 'select', metres: initial }, { type: 'play' },
            { type: 'tick', metres: initial / 2 }, ...events, { type: 'play' }, { type: 'tick', metres: Number.MAX_VALUE }];
        for (const event of steps) {
            const previous = state;
            state = walk(Object.freeze(previous), Object.freeze(event));
            const { type, metres } = event;
            assert.ok(0 <= state.distance && state.distance <= state.metres && Number.isFinite(state.metres));
            if (state.distance === state.metres) assert.equal(state.running, false);
            if (type === 'clear') {
                assert.deepEqual(state, { distance: 0, metres: 0, running: false });
            } else if (type === 'select' && typeof metres === 'number' && Number.isFinite(metres) && metres >= 0) {
                assert.deepEqual(state, { distance: 0, metres: metres || 0, running: false });
            } else if (type === 'play' || type === 'pause') {
                assert.deepEqual(state, { ...previous, running: type === 'play' && previous.metres > previous.distance });
            } else if (type === 'tick' && previous.running && typeof metres === 'number' && Number.isFinite(metres) && metres > 0) {
                assert.equal(state.metres, previous.metres);
                assert.equal(state.distance, Math.min(previous.metres, previous.distance + metres));
                assert.equal(state.running, state.distance < state.metres);
            } else {
                assert.deepEqual(state, previous);
            }
        }
        assert.equal(state.distance, state.metres);
    }), opts);
});

// Seed 2026121401, running guard removed. Shrunk to selecting and ticking the smallest positive distance.
it('P-ROOM-03: a tick after selection cannot resume a paused walk', () => {
    const paused = walk({ distance: 0.5, metres: 1, running: true }, { type: 'select', metres: Number.MIN_VALUE });
    assert.deepEqual(walk(paused, { type: 'tick', metres: Number.MIN_VALUE }), paused);
});

// Seed 2026121401, [1,[{type:"select",metres:-0}]]. Keep distance and length identical on arrival.
it('P-ROOM-03: negative zero selects a completed zero-length walk', () => {
    assert.deepEqual(walk({ distance: 0.5, metres: 1, running: true }, { type: 'select', metres: -0 }),
        { distance: 0, metres: 0, running: false });
});
