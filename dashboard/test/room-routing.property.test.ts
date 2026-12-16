import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import fc from 'fast-check';
import { it } from 'vitest';

type Point = { x: number; z: number };
type Floor = {
    start: Point | null;
    nearest(x: number, z: number): Point | null;
    route(a: Point | null, b: Point | null): { points: Point[]; metres: number } | null;
};
const js = readFileSync(resolve(__dirname, '../../docs/grids/room-routing.js'), 'utf8');
const roomFloor: (size: { length: number; width: number }, items: unknown[]) => Floor = new Function(js + '\nreturn roomFloor;')();
const opts = { seed: Number(process.env.PBT_SEED ?? Math.floor(Math.random() * 2 ** 31)), numRuns: Number(process.env.PBT_RUNS ?? 1000) };
console.log('[room routing]', opts);

const grid = fc.record({ cols: fc.integer({ min: 1, max: 7 }), rows: fc.integer({ min: 1, max: 7 }) }).map(({ cols, rows }) => {
    const length = cols * 0.3 - 0.05, width = rows * 0.3 - 0.03;
    const dx = length / cols, dz = width / rows;
    const points = Array.from({ length: cols * rows }, (_, i) => ({
        x: (i % cols + 0.5) * dx - length / 2, z: (Math.floor(i / cols) + 0.5) * dz - width / 2,
    }));
    return { size: { length, width }, points, dx, dz, cols, rows };
});
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z);
const pick = fc.nat({ max: 1000 });

// P-ROOM-01: independent Bellman–Ford distances on a generated four-neighbour graph.
it('P-ROOM-01: every trip uses open cardinal steps of minimum total length or returns null', () => {
    fc.assert(fc.property(grid.chain(g => fc.tuple(fc.constant(g), fc.array(fc.boolean(), {
        minLength: g.points.length, maxLength: g.points.length,
    }))), fc.array(pick, { minLength: 2, maxLength: 8 }), ([{ points, size, cols, dx, dz }, blocked], stops) => {
        const floor = roomFloor(size, points.flatMap(({ x, z }, i) => blocked[i]
            ? [{ kind: 'work_desk', pos: [x, 0.5, z], size: [0.1, 1, 0.1] }] : []));
        const edges: number[][] = [];
        for (let i = 0; i < points.length; i++) {
            if (blocked[i]) continue;
            if (i % cols && !blocked[i - 1]) edges.push([i - 1, i, dx]);
            if (i >= cols && !blocked[i - cols]) edges.push([i - cols, i, dz]);
        }
        const cell = (p: Point | null) => p ? points.findIndex(q => distance(p, q) < 1e-8) : -1;
        let from = floor.start;
        for (const stop of stops) {
            const target = points[stop % points.length];
            const to = floor.nearest(target.x, target.z);
            const trip = floor.route(from, target);
            if (blocked.every(Boolean)) { assert(!from && !to && !trip); continue; }
            const start = cell(from), end = cell(to);
            assert(start >= 0 && end >= 0 && !blocked[start] && !blocked[end]);
            const cost = points.map((_, i) => i === start ? 0 : Infinity);
            for (let pass = 0; pass < points.length; pass++) {
                for (const [a, b, weight] of edges) {
                    cost[a] = Math.min(cost[a], cost[b] + weight);
                    cost[b] = Math.min(cost[b], cost[a] + weight);
                }
            }
            if (!Number.isFinite(cost[end])) { assert.equal(trip, null); continue; }
            assert(trip);
            const ids = trip.points.map(cell);
            assert.equal(ids[0], start);
            assert.equal(ids.at(-1), end);
            let total = 0;
            for (let i = 1; i < ids.length; i++) {
                const edge = edges.find(([a, b]) => a === Math.min(ids[i - 1], ids[i]) && b === Math.max(ids[i - 1], ids[i]));
                assert(edge);
                total += edge[2];
            }
            assert(Math.abs(total - cost[end]) < 1e-8 && Math.abs(total - trip.metres) < 1e-8);
            from = to;
        }
    }), opts);
});

// Clip the item's polygon to each cell and measure the intersection independently.
function overlaps(polygon: Point[], centre: Point, dx: number, dz: number) {
    for (const axis of ['x', 'z'] as const) for (const side of [-1, 1]) {
        const half = (axis === 'x' ? dx : dz) / 2;
        const clipped: Point[] = [];
        for (let i = 0; i < polygon.length; i++) {
            const a = polygon[i], b = polygon[(i + 1) % polygon.length];
            const da = side * (a[axis] - centre[axis]) - half;
            const db = side * (b[axis] - centre[axis]) - half;
            if (da <= 0) clipped.push(a);
            if ((da <= 0) !== (db <= 0)) {
                const t = da / (da - db);
                clipped.push({ x: a.x + t * (b.x - a.x), z: a.z + t * (b.z - a.z) });
            }
        }
        polygon = clipped;
    }
    // Measure from a clipped vertex to avoid cancellation far from the origin.
    // Scale the tolerance by perimeter so small corners survive while edge contact stays open.
    const origin = polygon[0];
    let twiceArea = 0, perimeter = 0;
    for (let i = 0; i < polygon.length; i++) {
        const p = polygon[i], q = polygon[(i + 1) % polygon.length];
        twiceArea += (p.x - origin.x) * (q.z - origin.z) - (p.z - origin.z) * (q.x - origin.x);
        perimeter += distance(p, q);
    }
    return Math.abs(twiceArea) > 1e-10 * perimeter;
}

const object = fc.record({
    x: fc.integer({ min: -10, max: 10 }), z: fc.integer({ min: -10, max: 10 }),
    w: fc.integer({ min: 1, max: 24 }), h: fc.integer({ min: 1, max: 24 }),
    angle: fc.integer({ min: -12, max: 12 }),
    kind: fc.constantFrom('partition', 'shelf', 'console_table', 'service_desk'),
});

it('P-ROOM-02: rotated solids block overlapping cells, overlays leave them open, and snapping never enters a solid', () => {
    fc.assert(fc.property(grid, object, pick, ({ points, size, dx, dz }, { x, z, w, h, angle, kind }, n) => {
        const rotY = angle * Math.PI / 12, c = Math.cos(rotY), s = Math.sin(rotY);
        const box = { kind, pos: [x / 10, 0.5, z / 10], size: [w / 10, 1, h / 10], rotY };
        const polygon = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => ({
            x: x / 10 + (u * w * c + v * h * s) / 20, z: z / 10 + (v * h * c - u * w * s) / 20,
        }));
        const open = points.filter(p => !overlaps(polygon, p, dx, dz));
        const marker = { size: [5, 1, 5], pos: [0, 0.5, 0] };
        const floor = roomFloor(size, [box, { ...marker, kind: 'floor_marking' }, { ...marker, kind: 'light' },
            { ...marker, kind: 'cable_tray', pos: [0, 3.5, 0] }]);
        function check(p: Point, actual: Point | null) {
            if (!open.length) return assert.equal(actual, null);
            assert(actual && open.some(q => distance(q, actual) < 1e-8));
            assert(Math.abs(distance(actual, p) - Math.min(...open.map(q => distance(q, p)))) < 1e-8);
        }
        check({ x: 0, z: 0 }, floor.start);
        for (const p of points) check(p, floor.nearest(p.x, p.z));
        const door = { kind: 'door', size: [0.1, 2, 0.1], pos: [points[0].x, 1, points[0].z] };
        const landing = roomFloor(size, [box, door]).start;
        if (open.length) assert(landing && open.some(q => distance(landing, q) < 1e-8));
        else assert.equal(landing, null);
        assert.equal(floor.nearest(NaN, n), null);
        assert.equal(floor.route(floor.start, { x: Infinity, z: n }), null);
        const large = 200 + n;
        const corner = roomFloor({ length: large, width: large }, []).nearest(large, large);
        assert(corner && Math.abs(corner.x - (large / 2 - large / 1024)) < 1e-8 && corner.z === corner.x);
    }), opts);
});

// P-ROOM-01 seed 121431: a missing row-boundary guard joined the last and first
// cells of adjacent rows, bypassing a pair of diagonally touching obstacles.
it('keeps the two sides of a blocked corner separate', () => {
    const floor = roomFloor({ length: 2.05, width: 0.57 }, [0, 1].map(i => ({
        kind: 'partition', pos: [-i * 2.05 / 7, 0.5, (i - 0.5) * 0.285], size: [0.1, 1, 0.1],
    })));
    assert.equal(floor.route({ x: 0, z: 0.14 }, { x: -0.88, z: -0.14 }), null);
});

// P-ROOM-02 seed 121431: reversing the rotation sign blocked both cells.
it('rotates in the same direction as the Three.js room', () => {
    const floor = roomFloor({ length: 0.25, width: 0.57 }, [
        { kind: 'partition', pos: [0.1, 0.5, 0.1], size: [0.1, 1, 0.2], rotY: -Math.PI / 4 },
    ]);
    assert.deepEqual(floor.start, { x: 0, z: -0.1425 });
});

// P-ROOM-02 seed 1444595394: the partition tip clips the second cell by about 2.5e-14 m².
it('distinguishes a rotated tip inside a cell from edge contact', () => {
    const width = 7 * 0.3 - 0.03, dz = width / 7;
    const centre = { x: 0, z: 1.5 * dz - width / 2 };
    const rotY = -Math.PI / 12, c = Math.cos(rotY), s = Math.sin(rotY);
    const polygon = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => ({
        x: 0.3 * u * c + v * s, z: 0.6 + v * c - 0.3 * u * s,
    }));
    assert(overlaps(polygon, centre, 0.25, dz));
    const floor = roomFloor({ length: 0.25, width }, [
        { kind: 'partition', pos: [0, 0.5, 0.6], size: [0.6, 1, 2], rotY },
    ]);
    assert.deepEqual(floor.nearest(0, centre.z), { x: 0, z: dz / 2 - width / 2 });
    const edge = centre.z + dz / 2;
    assert(!overlaps([{ x: -1, z: edge }, { x: 1, z: edge }, { x: 0, z: 0 }], centre, 0.25, dz));
});
