/**
 * The crew layout is one definition (not a registered property: checked by this parity only): records the crew-model layout from the TypeScript (crew-layout.ts) into
 * viz-rs/fixtures/crew-parity.json, which `cargo test` in viz-rs/ replays against the Rust port
 * (src/crew_layout.rs) within 1e-6: the published Genesis (viz-rs/fixtures/genesis.json, a copy of
 * /grids/data/genesis.json), the Genesis with its plant modules (viz-rs/fixtures/genesis-plant.json) and
 * 150 generated models (fixed seed). The fixture is checked in; this
 * test fails when the TypeScript and the fixture disagree. After a deliberate change, re-record with
 * `UPDATE_VIZ_PARITY=1 npx vitest run test/crew-layout-parity.test.ts` and change crew_layout.rs in
 * the same PR.
 */
import fs from 'node:fs';
import path from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { layoutCrew, parseCrewModel, plantPoint, type CrewLayout } from '@/components/worldmap/crew-layout';
import { crewModelArb } from './crew-model-arb';

const FIXTURE = path.resolve(__dirname, '../../viz-rs/fixtures/crew-parity.json');
const GENESIS = path.resolve(__dirname, '../../viz-rs/fixtures/genesis.json');
const GENESIS_PLANT = path.resolve(__dirname, '../../viz-rs/fixtures/genesis-plant.json');
const SEED = 20261128;
const GENERATED = 150;

/** Numbers rounded to 1e-7 so the fixture stays small; the Rust side compares within 1e-6. */
function round(x: unknown): unknown {
    if (typeof x === 'number') return Math.round(x * 1e7) / 1e7;
    if (Array.isArray(x)) return x.map(round);
    if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, round(v)]));
    return x;
}

const PRIMS = ['box', 'cyl', 'tube', 'cone', 'sphere', 'dish', 'disc'];
const FINS = ['plate', 'dark', 'frame', 'white', 'foil', 'nozzle', 'glow', 'blink'];
const flat = (x: unknown): number[] => (typeof x === 'number' ? [x] : Array.isArray(x) ? x.flatMap(flat) : []);
const sum = (x: unknown): number => flat(x).reduce((a, b) => a + b, 0);

/**
 * What Rust compares, by order: every parcel cell and spoke whole; every `every`-th shell ring and
 * block whole; and the sums of all shell points and of all block numbers (so a drift anywhere shows).
 */
function view(l: CrewLayout, every: number): unknown {
    const blockNums = (b: CrewLayout['blocks'][number]) => [b.pos, b.basis, b.size, b.shade, b.lit];
    return {
        rs: l.rs, x0: l.x0, x1: l.x1, xm: l.xm, ext: l.ext, spine: l.spine, hub: l.hub,
        wings: l.wings.map((w) => ({
            id: w.id, color: w.color, rIn: w.rIn, rOut: w.rOut, n: w.n, decks: w.decks,
            rings: w.shell.map((r, i) => [i, r]).filter(([i]) => (i as number) % every === 0), shellSum: sum(w.shell),
        })),
        spokes: l.spokes.map((s) => ({ id: s.id, p0: s.p0, p1: s.p1, width: s.width, collar: s.collar, elevator: s.elevator, index: s.index })),
        plant: l.plant && {
            xc: l.plant.xc, x0: l.plant.x0, x1: l.plant.x1, rIn: l.plant.rIn, rOut: l.plant.rOut, halfWidth: l.plant.halfWidth, decks: l.plant.decks,
            modules: l.plant.modules, bands: l.plant.bands, links: l.plant.links,
        },
        parcels: l.parcels.map((c) => ({ id: c.id, wing: c.wing, module: c.module, color: c.color, built: c.built, u0: c.u0, u1: c.u1, rLo: c.rLo, rHi: c.rHi, center: c.center, corners: c.corners })),
        blockCount: l.blocks.length,
        blocks: l.blocks.map((b, i) => ({ i, wing: b.wing, pos: b.pos, basis: b.basis, size: b.size, shade: b.shade, lit: b.lit })).filter((b) => b.i % every === 0),
        blockSum: sum(l.blocks.map(blockNums)),
        detail: {
            built: l.details.built, skipped: l.details.skipped, count: l.details.instances.length,
            // the order of (primitive, finish), as one checksum: Σ (key index + 1) · (i + 1)
            kinds: l.details.instances.reduce((acc, d, i) => acc + (PRIMS.indexOf(d.prim) * FINS.length + FINS.indexOf(d.fin) + 1) * (i + 1), 0),
            every: l.details.instances.map((d, i) => ({ i, m: d.m, color: d.color })).filter((d) => d.i % (every * 10 + 7) === 0),
            mSum: sum(l.details.instances.map((d) => d.m)), colorSum: sum(l.details.instances.map((d) => d.color)),
            // weighted so mirror-image pieces (±x nozzles, ±s laces) cannot cancel out in the sum
            mWeighted: l.details.instances.reduce((acc, d, i) => acc + ((i % 7) + 1) * d.m.reduce((a2, v, k) => a2 + ((k % 5) + 1) * v, 0), 0),
        },
    };
}

function record(): unknown {
    const genesis = parseCrewModel(JSON.parse(fs.readFileSync(GENESIS, 'utf8')));
    if (!genesis) throw new Error('genesis.json does not parse');
    const plant = parseCrewModel(JSON.parse(fs.readFileSync(GENESIS_PLANT, 'utf8')));
    if (!plant?.plant) throw new Error('genesis-plant.json does not parse with its plant');
    const models = fc.sample(crewModelArb, { seed: SEED, numRuns: GENERATED }).map((model) => parseCrewModel({ model }));
    const ok = models.filter((m): m is NonNullable<typeof m> => m !== null);
    if (ok.length !== GENERATED) throw new Error(`${GENERATED - ok.length} generated models did not parse`);
    // the models as they are (Rust lays them out again); only the answers are rounded
    return {
        seed: SEED,
        genesis: { model: genesis, layout: round(view(layoutCrew(genesis), 10)) },
        genesisPlant: { model: plant, layout: round(view(layoutCrew(plant), 10)) },
        generated: ok.map((m) => ({ model: m, layout: round(view(layoutCrew(m), 35)) })),
    };
}

describe('crew layout parity fixture (TypeScript = Rust)', () => {
    it('matches the TypeScript layout', () => {
        const now = JSON.stringify(record());
        if (process.env.UPDATE_VIZ_PARITY === '1') fs.writeFileSync(FIXTURE, now + '\n');
        const saved = JSON.stringify(JSON.parse(fs.readFileSync(FIXTURE, 'utf8')));
        expect(saved, 'viz-rs/fixtures/crew-parity.json is stale: re-record it (see the header) and change crew_layout.rs').toBe(now);
    });

    it('lays out the published Genesis: 6 wings, 12 spokes, every parcel in a cell, every block', () => {
        const g = parseCrewModel(JSON.parse(fs.readFileSync(GENESIS, 'utf8')))!;
        const l = layoutCrew(g);
        expect(l.wings.map((w) => w.id)).toEqual(['A', 'B', 'C', 'D', 'E', 'F']);
        expect(l.spokes).toHaveLength(12);
        expect(l.parcels).toHaveLength(52);
        expect(l.parcels[0].id).toBe('A-01-d1');
        expect(l.blocks).toHaveLength(2291);
        expect(l.parcels.filter((c) => c.built)).toHaveLength(40);
    });

    it('lays out the Genesis plant: 4 modules, each P room where the crew put it (its floor at the room frame origin, its size the room volume)', () => {
        const raw = JSON.parse(fs.readFileSync(GENESIS_PLANT, 'utf8'));
        const l = layoutCrew(parseCrewModel(raw)!);
        expect(l.plant!.modules.map((m) => m.section)).toEqual([1, 2, 3, 4]);
        expect(l.plant!.links).toHaveLength(8);
        const rooms = raw.model.plant.rooms as { id: string; volume: { length: number; width: number; height: number }; frame: { origin: number[] } }[];
        const cells = l.parcels.filter((c) => c.module !== null);
        expect(cells.map((c) => c.id).sort()).toEqual(rooms.map((r) => r.id).sort());
        expect(cells).toHaveLength(12);
        expect(l.parcels.filter((c) => c.module === null)).toHaveLength(raw.model.parcels.length - 12);
        for (const c of cells) {
            const r = rooms.find((x) => x.id === c.id)!;
            const m = l.plant!.modules[c.module!];
            const floor = plantPoint(m.angle, l.plant!.xc, c.rHi, 0);
            for (let i = 0; i < 3; i++) expect(Math.abs(floor[i] - r.frame.origin[i])).toBeLessThan(1e-9);
            expect([c.u1 - c.u0, 2 * l.plant!.halfWidth, c.rHi - c.rLo]).toEqual([r.volume.length, r.volume.width, r.volume.height]);
            expect(c.wing).toBe('P');
        }
    });
});
