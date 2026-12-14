import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import fc from 'fast-check';
import { expect, it } from 'vitest';

type State = { path: number[]; running: boolean };
type Edge = [number, number];
type Action = { type: 'select'; node: unknown } | { type: 'play' | 'pause' | 'tick' };

const html = readFileSync(resolve(__dirname, '../../docs/reports/nous-indoor-navigation-2026-12-14.html'), 'utf8');
const script = html.match(/<script id="routes">([\s\S]*?)<\/script>/)?.[1];
if (!script) throw new Error('City Hall route controller missing');
const navigate = new Function(script + '\nreturn navigate;')() as (s: State, a: Action, edges: Edge[]) => State;

const seed = Number(process.env.PBT_SEED ?? Math.floor(Math.random() * 2 ** 31));
const numRuns = Number(process.env.PBT_RUNS ?? 1000);
console.log(`[indoor properties] seed=${seed} runs=${numRuns}`);

const size = 8;
const node = fc.integer({ min: 0, max: size - 1 });
const select = fc.record({
    type: fc.constant('select' as const),
    node: fc.oneof(node, node, fc.constantFrom(-1, size, Number.MAX_SAFE_INTEGER, null, '0', '大厅', 1.5)),
});
const action = fc.oneof(select, fc.record({ type: fc.constantFrom<'play' | 'pause' | 'tick'>('play', 'pause', 'tick', 'tick') }));

// Floyd–Warshall computes lengths independently of which tied route the preview picks.
function distances(edges: Edge[]) {
    const d = Array.from({ length: size }, (_, i) =>
        Array.from({ length: size }, (_, j) => i === j ? 0 : Infinity));
    for (const [a, b] of edges) if (a !== b) d[a][b] = d[b][a] = 1;
    for (let k = 0; k < size; k++)
        for (let i = 0; i < size; i++)
            for (let j = 0; j < size; j++)
                d[i][j] = Math.min(d[i][j], d[i][k] + d[k][j]);
    return d;
}

it('City Hall (P-INDOOR-01 and P-INDOOR-02) previews shortest connected paths and advances one edge per running tick', () => {
    fc.assert(fc.property(
        fc.array(fc.tuple(node, node), { maxLength: 40, size: 'max' }), node, select,
        fc.array(action, { maxLength: 60, size: 'max' }),
        (edges, start, destination, actions) => {
            const d = distances(edges);
            let state: State = { path: [start], running: false };
            const sequence: Action[] = [destination, { type: 'play' }, { type: 'tick' }, ...actions];
            for (const step of sequence) {
                const { running, path } = state;
                Object.freeze(path);
                const next = navigate(Object.freeze(state), step, edges);
                if (step.type === 'select') {
                    const target = step.node;
                    if (typeof target !== 'number' || !Number.isFinite(d[path[0]][target])) {
                        expect(next).toEqual(state);
                    } else {
                        expect(next.running).toBe(false);
                        expect(next.path[0]).toBe(path[0]);
                        expect(next.path.at(-1)).toBe(target);
                        expect(next.path.length).toBe(d[path[0]][target] + 1);
                        for (let i = 1; i < next.path.length; i++)
                            expect(d[next.path[i - 1]][next.path[i]]).toBe(1);
                    }
                } else {
                    const remaining = step.type === 'tick' && running ? path.slice(1) : path;
                    const moving = step.type === 'play' || (step.type === 'tick' && running);
                    expect(next).toEqual({ path: remaining, running: moving && remaining.length > 1 });
                }
                state = next;
            }
        },
    ), { seed, numRuns });
});
