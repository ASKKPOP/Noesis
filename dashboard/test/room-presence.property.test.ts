import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import fc from 'fast-check';
import { it } from 'vitest';

type Marker = { label: string; icon: number; self: boolean };
type Point = [number, number];
const source = readFileSync(resolve(__dirname, '../../docs/grids/room-view.js'), 'utf8');
const { presence, points }: {
    presence: (room: string, incoming: string, markers: unknown) => Marker[] | null;
    points: (markers: Marker[], local: Point, entry: Point, center: Point) => Point[];
} = new Function('window', source + '\nreturn {presence:floorPresence,points:floorPresencePoints};')({});
const opts = {
    seed: Number(process.env.PBT_SEED ?? 20261215),
    numRuns: Number(process.env.PBT_RUNS ?? 1_000),
};
console.info('[room floor presence]', opts);

const coordinate = fc.integer({ min: -1_000, max: 1_000 });
const point = fc.tuple(coordinate, coordinate);
const marker = fc.record({
    label: fc.string({ minLength: 1, maxLength: 24 }).filter(label => !!label.trim()),
    icon: fc.integer({ min: -1, max: 7 }),
    self: fc.constant(false),
});
const local: Marker = { label: 'Your Nous', icon: 0, self: true };
const room = 'B-01-d1';

it('P-FLOORAV-01: the current room projects one distinct floor pin per present Nous', () => {
    fc.assert(fc.property(fc.array(marker, { minLength: 1, maxLength: 36 }),
        point, point, point, (peers, viewer, doorway, center) => {
            const live = [local, ...peers, peers[0]];
            assert.equal(presence(room, 'B-01-d2', live), null);
            assert.deepEqual(presence(room, room, []), []);
            assert.deepEqual(presence(room, room, peers), []);
            const valid = presence(room, room, [...live, local, { icon: 100 }]);
            assert.deepEqual(valid, live);
            const positions = points(valid!, viewer, doorway, center);
            assert.deepEqual(positions[0], viewer);
            assert.equal(new Set(positions.map(p => p.join(','))).size, live.length);
            for (const [x, y] of positions.slice(1)) {
                assert.ok(Math.abs(x - viewer[0]) >= 48 || Math.abs(y - viewer[1]) >= 44);
            }
        }), opts);
});

it('P-FLOORAV-01: a peer at the viewer’s candidate marker position gets a separate pin', () => {
    const peer = { label: 'Occupant 1', icon: -1, self: false };
    const avatars = presence(room, room, [local, peer]);
    assert.deepEqual(avatars, [local, peer]);
    assert.deepEqual(points(avatars!, [54, 0], [0, 0], [240, 120]), [[54, 0], [108, 0]]);
});

it('P-FLOORAV-01: an incoming room update cannot replace another room’s pins', () => {
    assert.equal(presence(room, 'B-01-d2', [local, { label: '!', icon: 0, self: false }]), null);
});
