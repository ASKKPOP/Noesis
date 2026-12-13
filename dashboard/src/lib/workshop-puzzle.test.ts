import fc from 'fast-check';
import { expect, it } from 'vitest';
import {
    HEIGHT,
    INITIAL,
    MIRRORS,
    SOURCE,
    TARGET,
    WIDTH,
    trace,
    turn,
    type MirrorState,
    type Orientation,
} from './workshop-puzzle';

const seed = Number(process.env.PBT_SEED ?? 74101);
const numRuns = Number(process.env.PBT_RUNS ?? 1000);
const orientations = ['slash', 'backslash'] as const;
const orientation = fc.constantFrom(...orientations);
const configuration = fc.tuple(orientation, orientation, orientation);
const solution = ['slash', 'slash', 'backslash'] as const;

const directions = [
    [0, -1],
    [1, 0],
    [0, 1],
    [-1, 0],
] as const;
const reflections = { slash: [1, 0, 3, 2], backslash: [3, 2, 1, 0] } as const;

it('P-WORKSHOP-01 requires turning every mirror from reset and lights exactly one arrangement', () => {
    const states = orientations.flatMap(a => orientations.flatMap(b => orientations.map(c => [a, b, c] as const)));
    expect(states.filter(state => trace(state).won)).toEqual([solution]);
    expect(trace(INITIAL).won).toBe(false);
    expect(INITIAL).toEqual(['backslash', 'backslash', 'slash']);
    const nearMiss = turn(turn(INITIAL, 0), 1);
    expect(nearMiss).toEqual(['slash', 'slash', 'slash']);
    expect(trace(nearMiss).won).toBe(false);
    expect(trace(nearMiss).points.at(-1)).toEqual({ x: 5, y: -0.5 });
    expect(trace(turn(nearMiss, 2)).won).toBe(true);
});

it('P-WORKSHOP-01 traces the reflected beam to the target or the first board boundary', () => {
    fc.assert(fc.property(configuration, state => {
        const result = trace(state);
        expect(result.points[0]).toEqual(SOURCE);
        expect(result.points.length).toBeGreaterThan(1);
        expect(result.points.length).toBeLessThanOrEqual(WIDTH * HEIGHT * directions.length + 1);

        let heading = 1;
        for (let i = 1; i < result.points.length; i++) {
            const previous = result.points[i - 1];
            const index = MIRRORS.findIndex(({ x, y }) => x === previous.x && y === previous.y);
            if (index !== -1) heading = reflections[state[index]][heading];

            const [dx, dy] = directions[heading];
            const x = previous.x + dx;
            const y = previous.y + dy;
            const outside = x < 0 || y < 0 || x >= WIDTH || y >= HEIGHT;
            const expected = outside ? { x: previous.x + dx / 2, y: previous.y + dy / 2 } : { x, y };
            expect(result.points[i]).toEqual(expected);
            const target = x === TARGET.x && y === TARGET.y;
            expect(i === result.points.length - 1).toBe(outside || target);
        }

        expect(result.won).toBe(result.points.at(-1)?.x === TARGET.x && result.points.at(-1)?.y === TARGET.y);
    }), { seed, numRuns });
});

it('P-WORKSHOP-01 turns only the selected mirror and accepts repeat play from the initial state', () => {
    fc.assert(fc.property(configuration, fc.array(fc.integer({ min: -2, max: 4 }), { maxLength: 30 }), (state, moves) => {
        let current: MirrorState = Object.freeze(state);
        const expected: Orientation[] = [...state];
        for (const move of moves) {
            const before = current;
            current = turn(current, move);
            if (move >= 0 && move < 3) {
                expected[move] = expected[move] === 'slash' ? 'backslash' : 'slash';
                expect(turn(current, move)).toEqual(before);
            }
            expect(current).toEqual(expected);
            expect(trace(current).won).toBe(expected.every((value, i) => value === solution[i]));
        }
        expect(INITIAL).toEqual(['backslash', 'backslash', 'slash']);
    }), { seed, numRuns });
});
