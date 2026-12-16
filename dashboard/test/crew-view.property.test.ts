/**
 * Property tests for which renderer draws the outside of the crew-built Grid (crew-view.ts) and for
 * the store that acts on it (lib/stores/grid-station-store.ts), generated inputs only.
 * P-CREWVIEW-01…02 — verification/PROPERTIES.md. The stateful test runs generated sequences of the
 * actions in verification/tla/CrewView.tla against the real store (a fake stands in for the WASM
 * mount and the viewer's window only). Seed: FC_SEED, else random; printed. Cases: PBT_RUNS, else 1000.
 */
import fs from 'node:fs';
import path from 'node:path';
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bevyShown, INITIAL_OUTSIDE, outsideStep, type OutsideEvent, type OutsideState } from '@/components/worldmap/crew-view';
import { GridStationStore, type MountCrew } from '@/lib/stores/grid-station-store';
import type { BorderSource } from '@/lib/stores/border-store';
import type { CrewHandle } from '@/components/worldmap/orbital-bevy';
import { CREW_GRIDS, type CrewGrid } from '@/components/worldmap/crew-grids';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = process.env.PBT_RUNS ? Number(process.env.PBT_RUNS) : 1000;
console.log(`[crew-view properties] seed=${SEED} runs=${RUNS}`);
const opts = { seed: SEED, numRuns: RUNS };

const P = ['A-01-d1', 'A-02-d1', 'B-01-d1'];
const id = fc.oneof(fc.constantFrom(...P), fc.constant('X-99-d1'), fc.constant(null));
const list = fc.subarray(P);
const event: fc.Arbitrary<OutsideEvent> = fc.oneof(
    fc.constant({ type: 'mounted' as const }),
    fc.constant({ type: 'failed' as const }),
    fc.constant({ type: 'detached' as const }),
    fc.record({ type: fc.constant('map' as const), inside: id, enterable: list }),
    fc.record({ type: fc.constant('pick' as const), id }),
);

describe('crew view step function', () => {
    it('P-CREWVIEW-01: Bevy shows only mounted with no room open; after a failure it is the viewer for good', () => {
        fc.assert(
            fc.property(fc.array(event, { maxLength: 40 }), (evs) => {
                let s: OutsideState = INITIAL_OUTSIDE;
                let failed = false;
                for (const e of evs) {
                    s = outsideStep(s, e).s;
                    if (e.type === 'failed') failed = true;
                    if (failed) expect(s.renderer).toBe('three');
                    expect(bevyShown(s)).toBe(s.renderer === 'bevy' && s.inside === null);
                    if (e.type === 'map') expect(s.inside).toBe(e.inside);
                    if (e.type === 'map' && e.inside !== null) expect(s.picked).toBeNull();
                }
            }),
            opts,
        );
    });

    it('P-CREWVIEW-02: a pick opens a room only if it is enterable and Bevy was showing', () => {
        fc.assert(
            fc.property(fc.array(event, { maxLength: 40 }), (evs) => {
                let s: OutsideState = INITIAL_OUTSIDE;
                for (const e of evs) {
                    const before = s;
                    const r = outsideStep(s, e);
                    s = r.s;
                    if (r.open !== null) {
                        expect(e.type).toBe('pick');
                        expect(bevyShown(before)).toBe(true);
                        expect(before.enterable).toContain(r.open);
                        expect(e.type === 'pick' && e.id).toBe(r.open);
                    }
                    if (e.type === 'pick' && bevyShown(before) && e.id !== null && before.enterable.includes(e.id)) expect(r.open).toBe(e.id);
                }
            }),
            opts,
        );
    });
});

// ── the store, stateful ─────────────────────────────────────────────────────

type Act =
    | { a: 'Attach' } | { a: 'Detach' } | { a: 'MountOk'; k: number } | { a: 'MountFail'; k: number } | { a: 'Superseded'; k: number } | { a: 'Fatal' }
    | { a: 'ViewerReady'; parcels: string[] } | { a: 'ViewerState'; inside: string | null } | { a: 'Pick'; id: string | null }
    | { a: 'Camera'; name: 'overview' | 'spine' | 'earth' | 'wing' } | { a: 'Grid'; name: unknown } | { a: 'BevyGrid'; name: 'moon' | 'mars' };
const act: fc.Arbitrary<Act> = fc.oneof(
    fc.constant({ a: 'Attach' as const }),
    fc.constant({ a: 'Detach' as const }),
    // which of the mounts in flight settles: any order
    fc.record({ a: fc.constant('MountOk' as const), k: fc.nat(3) }),
    fc.record({ a: fc.constant('MountFail' as const), k: fc.nat(3) }),
    fc.record({ a: fc.constant('Superseded' as const), k: fc.nat(3) }),
    fc.constant({ a: 'Fatal' as const }),
    fc.record({ a: fc.constant('ViewerReady' as const), parcels: list }),
    fc.record({ a: fc.constant('ViewerState' as const), inside: fc.oneof(fc.constantFrom(...P), fc.constant(null)) }),
    fc.record({ a: fc.constant('Pick' as const), id }),
    fc.record({ a: fc.constant('Camera' as const), name: fc.constantFrom('overview' as const, 'spine' as const, 'earth' as const, 'wing' as const) }),
    // the Grid buttons (P-CREWGRIDS-01), with names that are not Grids too
    fc.record({ a: fc.constant('Grid' as const), name: fc.oneof(fc.constantFrom('genesis', 'moon', 'mars', 'venus', 'Moon', ''), fc.anything()) }),
    // a click on a forming Grid in Bevy: Bevy's camera goes there, and the page hears empty space, then the Grid
    fc.record({ a: fc.constant('BevyGrid' as const), name: fc.constantFrom('moon' as const, 'mars' as const) }),
);

const GENESIS = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../viz-rs/fixtures/genesis.json'), 'utf8'));
const flush = async (): Promise<void> => { for (let i = 0; i < 6; i++) await Promise.resolve(); };

type FakeHandle = CrewHandle & { disposed: boolean; dead: boolean; shows: boolean[]; cams: string[]; aim: string; onPick: (id: string | null) => void; onFatal: (why: string) => void; onGrid: (g: CrewGrid) => void };

afterEach(() => {
    document.body.innerHTML = '';
    window.history.replaceState(null, '', '/');
});

const PASSED: BorderSource = {
    subscribe: () => () => {},
    getSnapshot: () => ({ state: { at: 'citizen' }, info: { kind: 'idle' }, search: { kind: 'idle' } }),
    insideRefused: () => {},
};

describe('grid station store (stateful)', () => {
    it('P-CREWVIEW-01/02: any sequence of mounts, failures, viewer messages and picks keeps the view rules', async () => {
        window.history.replaceState(null, '', '/world/genesis?renderer=bevy');
        await fc.assert(
            fc.asyncProperty(fc.array(act, { maxLength: 30 }), async (acts) => {
                document.body.innerHTML = '';
                const iframe = document.createElement('iframe');
                document.body.appendChild(iframe);
                const win = iframe.contentWindow!;
                const posts: unknown[] = [];
                win.postMessage = ((m: unknown) => { posts.push(m); }) as typeof win.postMessage;

                const pending: { host: HTMLElement; resolve: (h: FakeHandle) => void; reject: (e: Error) => void; make: () => FakeHandle }[] = [];
                const handles: FakeHandle[] = [];
                const mount: MountCrew = (mountHost, json, onPick, onFatal, onGrid) => {
                    expect(JSON.parse(json).wings).toHaveLength(6);
                    return new Promise<CrewHandle>((resolve, reject) => {
                        const make = (): FakeHandle => {
                            const h: FakeHandle = {
                                disposed: false, dead: false, shows: [], cams: [], aim: 'genesis/overview', onPick, onFatal, onGrid,
                                show: (on) => { h.shows.push(on); },
                                camera: (n) => { h.cams.push(n); h.aim = `genesis/${n}`; },
                                labels: () => {},
                                grid: (g) => { h.aim = g; },
                                dispose: () => { h.disposed = true; },
                            };
                            handles.push(h);
                            return h;
                        };
                        pending.push({ host: mountHost, resolve, reject, make });
                    });
                };
                const fetchFn = (async () => ({ ok: true, status: 200, json: async () => GENESIS })) as unknown as typeof fetch;
                const info = vi.spyOn(console, 'info').mockImplementation(() => {});
                // past the border (D-V3-48): this test is about the renderers; the border is border-state.property.test.ts
                const store = new GridStationStore('genesis', '/grids', '', fetchFn, mount, PASSED);
                const unsub = store.subscribe(() => {});
                store.setFrame(win);
                await flush();

                let failed = false;
                let host: HTMLElement | null = null;
                const send = (data: unknown): void => { window.dispatchEvent(new MessageEvent('message', { data, origin: window.location.origin, source: win })); };
                const commit = GENESIS.commit;
                for (const x of acts) {
                    const before = store.getSnapshot();
                    const postsBefore = posts.length;
                    switch (x.a) {
                        case 'Attach': if (!host) { host = document.createElement('div'); document.body.appendChild(host); store.setBevyHost(host); } break;
                        case 'Detach': if (host) { store.setBevyHost(null); host.remove(); host = null; } break;
                        case 'MountOk': { const p = pending.splice(x.k % Math.max(1, pending.length), 1)[0]; if (p) p.resolve(p.make()); break; }
                        // a failure is Bevy's only for the box in the page (regression: one for a box that had left,
                        // or a superseded mount, used to switch to three.js for good)
                        case 'MountFail': { const p = pending.splice(x.k % Math.max(1, pending.length), 1)[0]; if (p) { p.reject(new Error('bevy: no frame in time')); if (p.host === host) failed = true; } break; }
                        case 'Superseded': { const p = pending.splice(x.k % Math.max(1, pending.length), 1)[0]; if (p) p.reject(new Error('bevy: superseded')); break; }
                        case 'Fatal': { const h = handles.find((q) => !q.disposed && !q.dead); if (h) { h.dead = true; h.onFatal('panic'); failed = true; } break; }
                        case 'ViewerReady': send({ source: 'noesis-grid-viewer', type: 'ready', grid: 'genesis', commit, parcels: x.parcels }); break;
                        case 'ViewerState': send({ source: 'noesis-grid-viewer', type: 'state', grid: 'genesis', commit, inside: x.inside }); break;
                        case 'Pick': { const h = handles.find((q) => !q.disposed && !q.dead); if (h) h.onPick(x.id); break; }
                        case 'Camera': store.cameraPreset(x.name); break;
                        case 'Grid': store.goToGrid(x.name); break;
                        // Bevy takes a click only while it shows (a paused, hidden canvas hears none)
                        case 'BevyGrid': { const h = handles.find((q) => !q.disposed && !q.dead); if (h && bevyShown(before.outside)) { h.onPick(null); h.aim = x.name; h.onGrid(x.name); } break; }
                    }
                    await flush();
                    const s = store.getSnapshot();
                    const live = handles.filter((h) => !h.disposed && !h.dead);
                    // P-CREWVIEW-01: one renderer: Bevy exactly while one live mount is in the page
                    expect(live.length).toBeLessThanOrEqual(1);
                    expect(s.outside.renderer === 'bevy').toBe(live.length === 1);
                    if (live.length === 1) {
                        // the live Bevy view shows the preset last chosen (told on mount if chosen before)
                        // (at Moon or Mars no Genesis preset is in view: the aim below says where the camera is)
                        if (s.grid === 'genesis') expect(live[0].cams.at(-1) ?? 'overview').toBe(s.camera);
                        // P-CREWGRIDS-01: the live Bevy view aims where the page says — Genesis at its preset, or a forming Grid
                        expect(live[0].aim).toBe(s.grid === 'genesis' ? `genesis/${s.camera}` : s.grid);
                        expect(host).not.toBeNull();
                        expect(live[0].shows.at(-1)).toBe(bevyShown(s.outside));
                    }
                    // the fallback says why exactly once (regression: it used to be silent)
                    expect(info.mock.calls.filter((c) => String(c[0]).startsWith('[grid-station] three.js fallback:')).length).toBe(s.outside.renderer === 'three' ? 1 : 0);
                    if (failed) expect(s.outside.renderer).toBe('three');
                    else expect(s.outside.renderer).not.toBe('three'); // no fallback without a real failure
                    // one drawing: the viewer's loop is paused exactly while Bevy shows the outside
                    const pauses = posts.filter((m) => (m as { type?: string }).type === 'pause') as { paused: boolean }[];
                    expect(pauses.at(-1)?.paused ?? false).toBe(bevyShown(s.outside));
                    expect(s.outside.inside).toBe(s.map.inside);
                    expect(CREW_GRIDS).toContain(s.grid);
                    // a Grid button with a name that is not a Grid changes nothing
                    if (x.a === 'Grid' && x.name !== 'genesis' && x.name !== 'moon' && x.name !== 'mars') expect(s).toBe(before);
                    // P-CREWVIEW-02: the store posts only an enter, for a room the viewer listed, after a pick on a showing Bevy
                    for (const m of posts.slice(postsBefore).filter((q) => (q as { type?: string }).type !== 'pause')) {
                        expect(x.a).toBe('Pick');
                        expect(bevyShown(before.outside)).toBe(true);
                        expect(m).toEqual({ source: 'noesis-grid-map', type: 'enter', parcel: (x as { id: string }).id });
                        expect(before.map.parcels).toContain((x as { id: string }).id);
                    }
                }
                unsub();
                store.setBevyHost(null);
                info.mockRestore();
            }),
            { ...opts, numRuns: Math.max(1000, RUNS) },
        );
    }, 120000);
});
