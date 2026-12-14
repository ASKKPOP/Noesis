import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import fc from 'fast-check';
import { it } from 'vitest';

const source = (file: string) => readFileSync(resolve(__dirname, '../../docs/grids', file), 'utf8');
const page = source('map.html');
const layout = new Function(page.slice(page.indexOf('var GUIDE_ROW_GAP'), page.indexOf('function guideSearch')) + '\nreturn guideLayout;')();
const { stationNetwork, stationNavigate } = new Function(source('navigation-core.js') + '\nreturn { stationNetwork, stationNavigate };')();
const opts = { seed: Number(process.env.PBT_SEED ?? Math.floor(Math.random() * 2 ** 31)), numRuns: Number(process.env.PBT_RUNS ?? 1000) };
console.log('[station navigation]', opts);

type State = { path: string[]; running: boolean };
type Network = {
    nodes: Map<string, { kind: string; wing: string | null; deck: number | null; label: string; x: number; y: number }>;
    edges: { a: string; b: string; metres: number; kind: string }[];
};
const station = fc.record({
    open: fc.integer({ min: 0, max: 3 }),
    deck: fc.integer({ min: -1, max: 4 }),
    section: fc.integer({ min: 0, max: 3 }),
    lifts: fc.array(fc.boolean(), { maxLength: 2 }),
    lengths: fc.tuple(fc.integer({ min: 5, max: 200 }), fc.integer({ min: 5, max: 200 })),
    links: fc.array(fc.constantFrom(-10, 10), { maxLength: 3 }),
    closed: fc.boolean(),
    gap: fc.boolean(),
    sign: fc.string({ unit: 'grapheme' }),
}).map(({ open, deck, section, lifts, lengths, links, closed, gap, sign }) => {
    const hall = (id: string, x: number) => ({ id, frame: { origin: [x, 15, 0] } });
    const parcel = (id: string, wing: string, section: number, deck: number, zone: string | null) =>
        ({ id, address: { wing, section, deck }, zone });
    const model = {
        spine: { sections: [{ x0: -100, x1: 40 }, { x0: gap ? 50 : 40, x1: 100 }] },
        hub: { radius: 19 },
        halls: [hall('hub', 0), hall('end', 90), hall('near', 0)],
        wings: [{ id: 'A', xc: 0, length: 100, width: 20, sections: 2, decks: 3, decksOpen: open, deckHeight: 4 }],
        spokes: lifts.map((elevator, i) => ({
            id: 's' + i, wing: 'A', elevator, u: i - 0.5, from: { x: i ? 15 : -15 }, length: lengths[i],
        })),
        plant: { xc: -60, length: 40, width: 20, decks: 2, deckHeight: 4, floorRadius: 40, modules: [{ section: 1 }, { section: 2 }], links },
        parcels: [parcel('home', 'A', 1, 1, 'residential'), parcel('shop', 'A', section, deck, closed ? null : 'shopping'),
            parcel('orphan', 'X', 1, 1, 'business'), parcel('p1', 'P', 1, 1, 'infrastructure'), parcel('p2', 'P', 2, 2, 'infrastructure')],
        rooms: [{ id: 'home', sign }, { id: 'unpublished', sign }],
    };
    const available = new Set(['hub', 'near']);
    if (!gap) available.add('end');
    if (lifts.some(Boolean) && open > 0) {
        available.add('home');
        if (!closed && deck >= 1 && deck <= open && section >= 1 && section <= 2) available.add('shop');
    }
    if (links.length) { available.add('p1'); available.add('p2'); }
    return { model, available };
});

// Independent all-pairs oracle, including the cost of each actual step in the result.
function distances({ nodes, edges }: Network) {
    const ids = [...nodes.keys()];
    const index = new Map(ids.map((id, i) => [id, i]));
    const direct = ids.map(a => ids.map(b => a === b ? 0 : Infinity));
    for (const { a, b, metres } of edges) {
        assert(a !== b && metres > 0 && Number.isFinite(metres));
        const i = index.get(a)!, j = index.get(b)!;
        direct[i][j] = direct[j][i] = Math.min(direct[i][j], metres);
    }
    const best = direct.map(row => row.slice());
    for (const k of index.values()) for (const i of index.values()) for (const j of index.values()) {
        best[i][j] = Math.min(best[i][j], best[i][k] + best[k][j]);
    }
    return (path: string[]) => {
        const total = path.slice(1).reduce((s, id, i) => s + direct[index.get(path[i])!][index.get(id)!], 0);
        assert(Number.isFinite(total));
        assert(Math.abs(total - best[index.get(path[0])!][index.get(path.at(-1)!)!]) < 1e-8);
    };
}

const target = fc.oneof(fc.constantFrom('home', 'hub', 'near', 'end', 'p1', 'p2', 'shop', 'orphan', 'unpublished', '__proto__'), fc.string({ unit: 'grapheme' }));
const actions = fc.array(fc.record({ type: fc.constantFrom('start', 'select', 'play', 'pause', 'tick'), id: target }), { maxLength: 32 });

it('P-STATION-01, P-STATION-02: rerouting and playback preserve a shortest connected trip after every action', () => {
    fc.assert(fc.property(station, target, actions, ({ model, available }, destination, sequence) => {
        const network: Network = stationNetwork(model, layout(model));
        const check = distances(network);
        const island = { ...network, edges: network.edges.filter(e => e.a !== 'near' && e.b !== 'near') };
        let state: State = { path: ['hub'], running: false };
        for (const type of ['start', 'select']) {
            assert.deepEqual(stationNavigate(island, state, { type, id: 'near' }), state);
        }
        for (const action of [{ type: 'select', id: destination }, { type: 'play', id: '' }, { type: 'tick', id: '' }, ...sequence]) {
            const { type, id } = action, { path, running } = state;
            const next: State = stationNavigate(network, state, action);
            if (type === 'select' && available.has(id)) {
                assert.equal(next.path[0], path[0]);
                assert.equal(next.path.at(-1), id);
                assert.equal(next.running, false);
            } else if (type === 'start' && available.has(id)) {
                assert.deepEqual(next, { path: [id], running: false });
            } else if (type === 'play' || type === 'pause') {
                assert.deepEqual(next, { path, running: type === 'play' && path.length > 1 });
            } else if (type === 'tick' && running) {
                assert.deepEqual(next, { path: path.slice(1), running: path.length > 2 });
            } else assert.deepEqual(next, state);
            check(next.path);
            assert(next.path.slice(1, -1).every(k => network.nodes.get(k)?.kind !== 'room'));
            state = next;
        }
    }), opts);
});

it('P-STATION-03: only published accessible doors are reachable and each is a leaf', () => {
    fc.assert(fc.property(station, ({ model, available }) => {
        const network: Network = stationNetwork(model, layout(model));
        const rooms = [...network.nodes].filter(([, n]) => n.kind === 'room').map(([id]) => id);
        assert.deepEqual(new Set(rooms), available);
        const trip = { path: ['hub'], running: false };
        const check = distances(network);
        for (const id of rooms) {
            assert.equal(network.edges.filter(e => e.a === id || e.b === id).length, 1);
            const route: State = stationNavigate(network, trip, { type: 'select', id });
            assert.equal(route.path[0], 'hub');
            assert.equal(route.path.at(-1), id);
            check(route.path);
        }
        if (available.has('home')) assert.equal(network.nodes.get('home')!.label, 'home door');
        const spineX = (kind: string) => new Set(network.edges.filter(e => e.kind === kind)
            .flatMap(e => [network.nodes.get(e.a)!, network.nodes.get(e.b)!]).filter(n => n.kind === 'spine').map(n => n.x));
        assert.deepEqual(spineX('spoke'), new Set(model.spokes.filter(s => s.elevator && model.wings[0].decksOpen).map(s => s.from.x)));
        assert.deepEqual(spineX('link'), new Set(model.plant.links.map(x => model.plant.xc + x)));
        if (available.has('p1')) {
            const route: State = stationNavigate(network, { path: ['p1'], running: false }, { type: 'select', id: 'p2' });
            assert(route.path.some(id => network.nodes.get(id)!.kind === 'spine'));
        }
    }), opts);
});

// P-STATION-02: seed 121421, paused-tick mutation shrank to select(end), tick.
// P-STATION-01/02: seed 121421, start(near) reset a trip after that door disconnected.
it('pending ticks and disconnected starts leave a newly selected trip in place', () => {
    const model = { spine: { sections: [{ x0: -100, x1: 100 }] }, halls: [
        { id: 'hub', frame: { origin: [0, 15, 0] } }, { id: 'end', frame: { origin: [90, 15, 0] } },
        { id: 'near', frame: { origin: [0, 15, 0] } },
    ] };
    const network: Network = stationNetwork(model, layout(model));
    const state = stationNavigate(network, { path: ['hub'], running: false }, { type: 'select', id: 'end' });
    assert.equal(state.path.at(-1), 'end');
    assert.deepEqual(stationNavigate(network, state, { type: 'tick' }), state);
    const playing = stationNavigate(network, state, { type: 'play' });
    const island = { ...network, edges: network.edges.filter(e => e.a !== 'near' && e.b !== 'near') };
    assert.deepEqual(stationNavigate(island, playing, { type: 'start', id: 'near' }), playing);
});
