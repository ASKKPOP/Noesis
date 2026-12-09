/**
 * Property tests for the map inside the Nous app (app-bridge.ts), generated inputs only.
 * P-APPMAP-01, P-APPMAP-02 — verification/PROPERTIES.md. Seed: FC_SEED, else random; printed on every run.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { appMapState, parseAppCommand } from '../app-bridge';
import { CAMERA_PRESETS, cameraPresets } from '../orbital-bevy';
import { CREW_GRIDS } from '../crew-grids';
import { insideOpen, type BorderState } from '../border-state';
import { INITIAL_MAP_STATE, wingSummary, type GridData } from '../grid-model';
import type { GridStationSnapshot } from '@/lib/stores/grid-station-store';
import type { BorderSnapshot } from '@/lib/stores/border-store';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = 1500;
console.log(`[app-bridge properties] seed=${SEED} runs=${RUNS}`);
const opts = { seed: SEED, numRuns: RUNS };

const wingId = fc.constantFrom('A', 'B', 'C', 'D', 'E', 'F');
const model = fc.record({
    wings: fc.uniqueArray(wingId, { maxLength: 6 }).map((ids) => ids.map((id, i) => ({ id, zone: ['home', 'business', 'civic'][i % 3] }))),
    n: fc.integer({ min: 0, max: 30 }),
    seed: fc.array(fc.nat(99), { minLength: 30, maxLength: 30 }),
}).map(({ wings, n, seed }): GridData['model'] => {
    const parcels = Array.from({ length: n }, (_, i) => ({
        id: `${wings[seed[i] % Math.max(wings.length, 1)]?.id ?? 'A'}-${String(i).padStart(2, '0')}-d1`,
        address: { wing: wings[seed[i] % Math.max(wings.length, 1)]?.id ?? 'A', section: i, deck: 1 },
        zone: 'business',
        ...(seed[i] % 3 === 0 ? { offer: 'build_yourself' as const } : seed[i] % 3 === 1 ? { offer: 'ready_built' as const } : {}),
    }));
    return { wings, parcels, interiors: parcels.filter((_, i) => seed[i] % 2 === 0).map((p) => ({ parcel: p.id, items: [] })) };
});
const border: fc.Arbitrary<BorderState> = fc.oneof(
    fc.constant({ at: 'center', note: 'none' } as BorderState),
    fc.constant({ at: 'checking' } as BorderState),
    fc.constant({ at: 'signin' } as BorderState),
    fc.constant({ at: 'refused', reason: 'unknown_did' } as BorderState),
    fc.option(fc.nat(), { nil: null }).map((e) => ({ at: 'visitor', expiresAt: e }) as BorderState),
    fc.constant({ at: 'citizen' } as BorderState),
);

const snapshot = fc.record({
    m: model, state: border, ok: fc.boolean(),
    roomPick: fc.array(fc.boolean(), { minLength: 30, maxLength: 30 }), extraRoom: fc.boolean(),
    renderer: fc.constantFrom('starting', 'bevy', 'three'), camera: fc.constantFrom(...CAMERA_PRESETS),
    grid: fc.constantFrom(...CREW_GRIDS), labels: fc.boolean(), picked: fc.option(fc.constantFrom('A-00-d1', 'X'), { nil: null }),
    inside: fc.option(fc.constantFrom('A-00-d1', 'B-01-d1'), { nil: null }), info: fc.boolean(),
}).map((g) => {
    const rooms = g.m.parcels.filter((_, i) => g.roomPick[i]).map((p) => p.id).concat(g.extraRoom ? ['Z-99-d9'] : []);
    const s: GridStationSnapshot = {
        load: g.ok ? { kind: 'ok', data: { grid: 'genesis', commit: 'a'.repeat(40), publishedAt: '2026-12-03T00:00:00Z', model: g.m, checker: { total: 10, failed: 1 } } } : { kind: 'loading' },
        map: { ...INITIAL_MAP_STATE, inside: g.inside }, sales: null, occupants: null,
        outside: { renderer: g.renderer as 'bevy', picked: g.picked, inside: g.inside, enterable: rooms },
        camera: g.camera, labels: g.labels, quality: 'high', grid: g.grid, border: g.state, rooms, inside: 'closed', viewKey: 0,
    };
    const b: BorderSnapshot = {
        state: g.state,
        info: g.info ? { kind: 'ok', data: { grid: 'genesis', polis: 'Genesis Polis', description: 'x', visibility: 'public', laws: ['L1'], zones: ['home'], land: { parcels: 3, built: 1, forSale: 1 }, nousCount: 3 } } : { kind: 'failed' },
        search: { kind: 'idle' },
    };
    return { s, b, g };
});

describe('P-APPMAP-01: the app panel shows what the web panel shows', () => {
    it('rooms only past the border and only opened ones, in model order; wings as wingSummary; cameras only under Bevy; JSON-safe', () => {
        let passedWithRooms = 0;
        fc.assert(fc.property(snapshot, ({ s, b }) => {
            const out = appMapState(s, b, 'genesis', 'status');
            const passed = insideOpen(s.border);
            expect(out.passed).toBe(passed);
            const model = s.load.kind === 'ok' ? s.load.data.model : null;
            if (!passed || !model) expect(out.rooms).toEqual([]);
            else {
                const want = model.parcels.filter((p) => s.rooms.includes(p.id)).map((p) => p.id);
                expect(out.rooms.map((r) => r.id)).toEqual(want);
                if (want.length) passedWithRooms++;
            }
            for (const r of out.rooms) expect(s.rooms).toContain(r.id);
            const ws = model ? wingSummary(model) : [];
            expect(out.wings.map((w) => [w.id, w.zone, w.parcels, w.buildYourself])).toEqual(ws.map((w) => [w.id, w.zone, w.parcels, w.buildYourself]));
            expect(out.wings.map((w) => w.built)).toEqual(ws.map((w) => (passed ? w.built : 0)));
            const bevy = s.outside.renderer === 'bevy';
            if (!bevy || !model) expect(out.cameras).toEqual([]);
            else {
                // one "Close to wing X" per wing, each its own key ('wing' for the first), every key a command the page takes
                const close = out.cameras.filter((c) => c.label.startsWith('Close to wing '));
                expect(close.map((c) => c.label)).toEqual(model.wings.map((w) => `Close to wing ${w.id}`));
                expect(close.map((c) => c.key)).toEqual(model.wings.map((w, i) => (i === 0 ? 'wing' : `wing:${w.id}`)));
                expect(new Set(out.cameras.map((c) => c.key)).size).toBe(out.cameras.length);
                for (const c of out.cameras) expect(parseAppCommand({ do: 'camera', key: c.key }, [], out.cameras.map((x) => x.key))).toEqual({ do: 'camera', key: c.key });
            }
            if (!bevy) expect(out.grids).toEqual([]);
            expect(out.camera === null || (bevy && s.grid === 'genesis')).toBe(true);
            expect(out.border.canShow).toBe(['center', 'refused', 'signin'].includes(s.border.at));
            expect(JSON.parse(JSON.stringify(out))).toEqual(out);
        }), opts);
        expect(passedWithRooms).toBeGreaterThan(RUNS / 10);
    });
});

describe('P-APPMAP-02: only the panel\'s own commands are taken', () => {
    const rooms = ['A-00-d1', 'B-01-d1'];
    const cameras = cameraPresets(['A', 'B', 'C'], true);
    it('every accepted command is one the panel offers, and nothing throws', () => {
        const any = fc.oneof(
            fc.anything(),
            fc.record({ do: fc.constantFrom('camera', 'grid', 'labels', 'enter', 'show', 'search', 'drop', 'eval'), key: fc.oneof(fc.constantFrom(...cameras), fc.constantFrom('wing:D', 'wing:', 'wing:A', 'Wing:B', 'wing:b'), fc.string().map((x) => `wing:${x}`), fc.string()), id: fc.oneof(fc.constantFrom(...CREW_GRIDS), fc.string()), room: fc.oneof(fc.constant(null), fc.constantFrom(...rooms), fc.string(), fc.integer()), q: fc.oneof(fc.string({ maxLength: 120 }), fc.integer()) }, { requiredKeys: ['do'] }),
        );
        let accepted = 0;
        fc.assert(fc.property(any, (x) => {
            const c = parseAppCommand(x, rooms, cameras);
            if (!c) return;
            accepted++;
            expect((x as { do: unknown }).do).toBe(c.do);
            if (c.do === 'camera') expect(cameras).toContain(c.key);
            if (c.do === 'grid') expect(CREW_GRIDS).toContain(c.id);
            if (c.do === 'enter') expect(c.room === null || rooms.includes(c.room)).toBe(true);
            if (c.do === 'search') expect(c.q.length).toBeLessThanOrEqual(80);
            expect(['camera', 'grid', 'labels', 'enter', 'show', 'search']).toContain(c.do);
        }), opts);
        expect(accepted).toBeGreaterThan(RUNS / 10);
    });

    it('every command the panel sends is taken unchanged', () => {
        const valid = fc.oneof(
            fc.constantFrom(...cameras).map((key) => ({ do: 'camera', key })),
            fc.constantFrom(...CREW_GRIDS).map((id) => ({ do: 'grid', id })),
            fc.constant({ do: 'labels' }), fc.constant({ do: 'show' }),
            fc.option(fc.constantFrom(...rooms), { nil: null }).map((room) => ({ do: 'enter', room })),
            fc.string({ maxLength: 80 }).map((q) => ({ do: 'search', q })),
        );
        fc.assert(fc.property(valid, (c) => { expect(parseAppCommand(c, rooms, cameras)).toEqual(c); }), opts);
        expect(parseAppCommand({ do: 'enter', room: 'C-02-d1' }, rooms, cameras)).toBeNull();
        expect(parseAppCommand({ do: 'search', q: 'x'.repeat(81) }, rooms, cameras)).toBeNull();
    });
});
