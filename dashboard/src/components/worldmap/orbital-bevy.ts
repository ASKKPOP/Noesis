/**
 * orbital-bevy — the orbital map rendered by Bevy (option C): viz-rs/ compiled to WASM and
 * served from /viz/ (built into the dashboard image by docker/Dockerfile.dashboard, stage 0). It returns the
 * same OrbitalHandle as the three.js scene, so OrbitalStation3D can use either; three.js stays
 * as the fallback when WebGL2 is missing, the bundle does not load, or Bevy draws no frame in
 * time.
 *
 * winit can build its event loop only once per page, so the Bevy app is started once and owns
 * one canvas for the life of the page. Unmounting the map detaches that canvas and pauses the
 * app; mounting it again re-attaches the canvas and resumes.
 */
import type { MountOpts, OrbitalHandle, OrbitalObjectEntry } from './orbital-station-scene';
import type { ParcelFeedEntry } from './OrbitalGenesisMap';
import type { GridZoneView } from './zone-view';
import { drawCrewLabel, drawLabel, drawNeonSign } from './neon-sign';
import { gridTarget, type CrewGrid } from './crew-grids';
import type { DistrictHandle, DistrictNous } from './district-scene';
import type { DistrictLot } from './district-layout';

/** The wasm-bindgen exports of viz-rs/src/web.rs. */
export interface VizModule {
    default(input?: unknown): Promise<unknown>;
    start(selector: string, callbacks: object): void;
    set_parcels(json: string): void;
    set_zones(json: string): void;
    set_objects(json: string): void;
    focus_grid(name: string): void;
    pulse(parcelId?: string): void;
    set_earth(width: number, height: number, rgba: Uint8Array): void;
    /** NASA's city lights for the crew view's night side (bundles before 2026-11-30 lack it). */
    set_earth_night?(width: number, height: number, rgba: Uint8Array): void;
    set_paused(paused: boolean): void;
    /** `{ parcels, modules, pickables, frames }` as JSON — for checks. */
    stats(): string;
    district_open(accent: number): void;
    district_close(): void;
    district_lots(json: string): void;
    district_nous(json: string): void;
    district_act(did: string, sign: string): void;
    district_pulse(lotId?: string): void;
    /** `{ open, lots, nous }` as JSON — for checks. */
    district_stats(): string;
    /** The crew-built Grid (D-V3-46): the JSON of crew-layout.ts `parseCrewModel`. Opens the crew view. */
    set_crew_model(json: string): void;
    /** Highlight a parcel by its crew id, or none. */
    crew_select(id?: string): void;
    /** Ease the crew view's camera to a preset: overview, spine, earth, wing. */
    crew_camera(name: string): void;
    /** Show the name labels (true) or none (false). Missing in bundles before it existed. */
    crew_labels?(on: boolean): void;
    /** Ease the crew view's camera to a Grid: genesis (the overview), moon or mars; others: no change. Missing in bundles before it existed. */
    crew_grid?(name: string): void;
    /** Pan the crew view's camera as a pointer drag of (dx, dy) screen pixels (y down). Missing in bundles before it existed. */
    crew_pan?(dx: number, dy: number): void;
    crew_close(): void;
    /** `{ open, wings, parcels, spokes, blocks }` as JSON — for checks. */
    crew_stats(): string;
}

export type OrbitalRenderer = 'bevy' | 'three';

/** `?renderer=three` forces the three.js scene, `?renderer=bevy` the Bevy one; Bevy is the default. */
export function rendererChoice(search: string, fallback: OrbitalRenderer = 'bevy'): OrbitalRenderer {
    const renderer = new URLSearchParams(search).get('renderer');
    return renderer === null ? fallback : renderer === 'three' ? 'three' : 'bevy';
}

const BASE = process.env.NEXT_PUBLIC_BASE_PATH ?? '';
const GLUE_URL = `${BASE}/viz/noesis_viz.js`;
/** NASA's Blue Marble (day) and Earth at Night (city lights), equirectangular, served from this site. */
export const EARTH_URL = `${BASE}/earth/day.jpg`;
export const EARTH_NIGHT_URL = `${BASE}/earth/night.jpg`;
/** The widest map handed to the WASM (the crew view lays the day map onto a 2048-texel sphere). */
const EARTH_MAX_W = 2048;
/** How long Bevy may take to draw its first frames before the map falls back to three.js. */
export const READY_TIMEOUT_MS = 20000;
const CANVAS_ID = 'noesis-bevy-canvas';

declare global {
    interface Window {
        __noesisViz?: { stats(): unknown; district(): unknown; crew(): unknown };
    }
}

let webgl2Available = (): boolean => {
    try { return !!document.createElement('canvas').getContext('webgl2'); } catch { return false; }
};
let importGlue = (): Promise<VizModule> => import(/* webpackIgnore: true */ GLUE_URL) as Promise<VizModule>;

/** Test seams: a fake WASM module and WebGL2 answer (jsdom has neither). */
export const __testing = {
    use(fake: { module: () => Promise<VizModule>; webgl2: boolean }): void {
        importGlue = fake.module; webgl2Available = () => fake.webgl2;
        modPromise = null; shell = null; earthSent = true; generation = 0; supersede = null; live = null;
    },
};

let modPromise: Promise<VizModule> | null = null;
let shell: HTMLDivElement | null = null;
let earthSent = false;

function loadModule(): Promise<VizModule> {
    modPromise ??= (async () => {
        const mod = await importGlue();
        await mod.default();
        // For inspection (like window.__forestScene): what the Bevy scene holds.
        window.__noesisViz = { stats: () => JSON.parse(mod.stats()), district: () => JSON.parse(mod.district_stats()), crew: () => JSON.parse(mod.crew_stats()) };
        return mod;
    })();
    modPromise.catch(() => { modPromise = null; });
    return modPromise;
}

/** The page-lifetime box + canvas Bevy renders into (it fits the canvas to this box). */
function bevyShell(): HTMLDivElement {
    if (shell) return shell;
    shell = document.createElement('div');
    shell.style.cssText = 'position:fixed;inset:0;display:block';
    shell.dataset.renderer = 'bevy';
    const c = document.createElement('canvas');
    c.id = CANVAS_ID;
    c.style.cssText = 'display:block;width:100%;height:100%;outline:none';
    // right-drag pans the map (viz-rs camera_input): no browser menu on the canvas
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    shell.appendChild(c);
    return shell;
}

function pixels(c: HTMLCanvasElement): { width: number; height: number; data: Uint8Array } {
    const img = c.getContext('2d')!.getImageData(0, 0, c.width, c.height);
    return { width: c.width, height: c.height, data: new Uint8Array(img.data.buffer) };
}

function signPixels(text: string, hex: number): { width: number; height: number; data: Uint8Array } {
    const c = drawNeonSign(text, hex);
    const img = c.getContext('2d')!.getImageData(0, 0, c.width, c.height);
    return { width: c.width, height: c.height, data: new Uint8Array(img.data.buffer) };
}

/** A map of Earth, decoded by the browser (the WASM carries no JPEG decoder), at most EARTH_MAX_W wide. */
function earthPixels(url: string = EARTH_URL): Promise<{ width: number; height: number; data: Uint8Array }> {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
            try {
                const k = Math.min(1, EARTH_MAX_W / Math.max(1, img.naturalWidth));
                const c = document.createElement('canvas');
                c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
                const x = c.getContext('2d')!; x.drawImage(img, 0, 0, c.width, c.height);
                const d = x.getImageData(0, 0, c.width, c.height);
                resolve({ width: c.width, height: c.height, data: new Uint8Array(d.data.buffer) });
            } catch (e) { reject(e); }
        };
        img.onerror = () => reject(new Error('earth texture'));
        img.src = url;
    });
}

/** Send Earth's day map, then its city lights, while the app is still the live one. A failure leaves the
 *  procedural Earth (and lets a later mount try again). */
function sendEarth(mod: VizModule, isLive: () => boolean): void {
    if (earthSent) return;
    earthSent = true;
    earthPixels(EARTH_URL)
        .then(({ width, height, data }) => {
            if (!isLive()) { earthSent = false; return; }
            mod.set_earth(width, height, data);
            if (typeof mod.set_earth_night !== 'function') return;
            return earthPixels(EARTH_NIGHT_URL).then(({ width: w, height: h, data: d }) => {
                if (isLive()) mod.set_earth_night!(w, h, d);
            });
        })
        .catch(() => { earthSent = false; /* Earth stays the procedural one */ });
}

/** Bevy's first frames, or a rejection after READY_TIMEOUT_MS (the caller then falls back). */
async function firstFrame(ready: Promise<void>): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        await Promise.race([ready, new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new Error('bevy: no frame in time')), READY_TIMEOUT_MS); })]);
    } finally {
        clearTimeout(timer);
    }
}

/** Each mount's number. The canvas and the app are shared, so only the newest mount may
 *  show, hide or pause them: an older one (React StrictMode mounts twice; a quick remount)
 *  stops quietly instead of tearing down the newer one. */
let generation = 0;

/** The mounted Bevy scene, while there is one: the district level borrows its canvas. */
interface LiveBevy { mod: VizModule; box: HTMLDivElement; home: HTMLCanvasElement; lost: Set<() => void> }
let live: LiveBevy | null = null;
/** Ends the previous mount's wait for the first frame when a newer mount starts. */
let supersede: (() => void) | null = null;

/**
 * Mount the Bevy scene in place of `canvas` (the three.js canvas, hidden while Bevy shows).
 * Rejects — leaving the page as it was — when Bevy cannot run here; the caller then mounts three.js.
 * `onFatal` is called if the app stops after it has mounted (the caller then mounts three.js).
 */
export async function mountOrbitalBevy(canvas: HTMLCanvasElement, opts: MountOpts, onFatal?: (why: string) => void): Promise<OrbitalHandle> {
    if (!webgl2Available()) throw new Error('webgl2 unavailable');
    const gen = ++generation;
    supersede?.();
    const mod = await loadModule();
    const isLive = (): boolean => gen === generation;
    if (!isLive()) throw new Error('bevy: superseded');
    const box = bevyShell();
    canvas.parentElement?.insertBefore(box, canvas);
    let resolveReady!: () => void;
    let rejectReady!: (e: Error) => void;
    let mounted = false;
    const ready = new Promise<void>((res, rej) => { resolveReady = res; rejectReady = rej; });
    supersede = () => rejectReady(new Error('bevy: superseded'));
    // The app panicked: it will not draw again on this page. Before ready the mount fails;
    // after it, the caller puts the three.js scene back.
    const fatal = (why: string): void => {
        if (!isLive()) return;
        if (live) { for (const f of [...live.lost]) f(); live = null; }
        box.remove(); canvas.style.display = 'block';
        if (mounted) onFatal?.(why); else rejectReady(new Error(`bevy: ${why}`));
    };
    mod.start(`#${CANVAS_ID}`, {
        onPick: (p: ParcelFeedEntry | null) => opts.onPick(p),
        onFocusLabel: (l: string) => opts.onFocusLabel?.(l),
        onFocusGrid: (n: string) => opts.onFocusGrid?.(n),
        renderSign: signPixels,
        renderLabel: (text: string, size: number, color: string) => pixels(drawLabel(text, size, color)),
        onReady: () => resolveReady(),
        onFatal: fatal,
    });
    try {
        await firstFrame(ready);
    } catch (e) {
        if (isLive()) { mod.set_paused(true); box.remove(); }
        throw e;
    }
    if (!isLive()) throw new Error('bevy: superseded');
    canvas.style.display = 'none';
    mounted = true;
    const me: LiveBevy = { mod, box, home: canvas, lost: new Set() };
    live = me;
    sendEarth(mod, isLive);
    return {
        setParcels: (parcels: ParcelFeedEntry[]) => mod.set_parcels(JSON.stringify(parcels)),
        setZones: (zones: readonly GridZoneView[]) => mod.set_zones(JSON.stringify(zones)),
        setObjects: (objects: OrbitalObjectEntry[]) => mod.set_objects(JSON.stringify(objects)),
        focusGrid: (name: string) => mod.focus_grid(name),
        pulse: (parcelId?: string) => mod.pulse(parcelId),
        dispose: () => {
            if (!isLive()) return;
            generation++; // nothing of this mount may act any more
            if (live === me) live = null;
            mod.set_paused(true); box.remove(); canvas.style.display = 'block';
        },
    };
}

/**
 * The district level in Bevy (D-V3-44, option C): the same app draws it with its own camera,
 * so the station's canvas moves into the district overlay (in front of `canvas`, the three.js
 * district canvas, hidden meanwhile) and goes back on close. Returns null when Bevy is not the
 * live renderer — the caller then mounts the three.js district. `onLost` is called if Bevy
 * stops while the district is open (the caller then mounts the three.js district).
 */
export function mountBevyDistrict(container: HTMLElement, canvas: HTMLCanvasElement, accent: number, onLost: () => void): DistrictHandle | null {
    const m = live;
    if (!m) return null;
    container.insertBefore(m.box, canvas);
    canvas.style.display = 'none';
    m.mod.district_open(accent);
    let closed = false;
    const lost = (): void => { closed = true; canvas.style.display = 'block'; onLost(); };
    m.lost.add(lost);
    return {
        setLots: (lots: readonly DistrictLot[]) => { if (!closed) m.mod.district_lots(JSON.stringify(lots)); },
        setNous: (nous: readonly DistrictNous[]) => { if (!closed) m.mod.district_nous(JSON.stringify(nous)); },
        act: (did: string, sign: string) => { if (!closed) m.mod.district_act(did, sign); },
        pulse: (lotId?: string) => { if (!closed) m.mod.district_pulse(lotId); },
        dispose: () => {
            if (closed) return;
            closed = true;
            m.lost.delete(lost);
            m.mod.district_close();
            canvas.style.display = 'block';
            // Back to the station, unless the station itself has gone meanwhile.
            if (live === m) m.home.parentElement?.insertBefore(m.box, m.home);
            else m.box.remove();
        },
    };
}

/** The crew-built Grid in Bevy, while mounted. */
export interface CrewHandle {
    /** Show the Bevy canvas and draw (true), or hide it and stop drawing (false; a room is open). */
    show(on: boolean): void;
    /** Ease the camera to a preset (CAMERA_PRESETS). */
    camera(name: CameraPreset): void;
    /** Name labels on or off. */
    labels(on: boolean): void;
    /** Ease the camera to a forming Grid (Moon, Mars; Genesis is the overview preset). */
    grid(name: CrewGrid): void;
    /** Pan the camera as a pointer drag of (dx, dy) screen pixels (y down): the map's arrows (map-pan.ts). */
    pan(dx: number, dy: number): void;
    dispose(): void;
}

/** The crew viewer's camera presets (scene.js PRESETS), in its button order, then the arrival dock (D-V3-48: Bevy only). */
export const CAMERA_PRESETS = ['overview', 'spine', 'earth', 'wing', 'dock'] as const;
export type CameraPreset = (typeof CAMERA_PRESETS)[number] | `wing:${string}`;

/**
 * The camera buttons a Grid offers, in order: 'wing' is close to its first wing (the viewer's own button), then,
 * where Bevy draws the outside, one `wing:<id>` per other wing and the arrival dock (the viewer has neither).
 */
export function cameraPresets(wingIds: readonly string[], bevy: boolean): CameraPreset[] {
    const out: CameraPreset[] = ['overview', 'spine', 'earth'];
    if (wingIds.length > 0) out.push('wing');
    if (bevy) {
        for (const id of wingIds.slice(1)) out.push(`wing:${id}`);
        out.push('dock');
    }
    return out;
}

const SUPERSEDED = 'bevy: superseded';
/** A mount that lost to a newer one (another map mounted, or this one remounted): not a failure of Bevy. */
export const isSuperseded = (e: unknown): boolean => e instanceof Error && e.message === SUPERSEDED;

/**
 * The outside of the crew-built Grid in Bevy (D-V3-45/46): the shared app's canvas moves into
 * `host` (filling it) and draws the station from `modelJson` (crew-layout.ts `parseCrewModel`, as
 * JSON). Resolves only once the crew view itself has been built and drawn (`onCrewReady(true)` from
 * viz-rs, not just the app's first frame), within READY_TIMEOUT_MS. Rejects — leaving `host` as it
 * was and the app paused — when Bevy cannot run here (no WebGL2, the bundle does not load or lacks
 * the crew view, the model is refused, no frame in time); with `isSuperseded(e)` when a newer mount
 * took over. `onPick` hears the crew id of a clicked parcel (null: empty space). `onFatal` is called
 * if the app stops, or a call into it throws, after it has mounted (the canvas has then left).
 * `onGrid` hears a forming Grid (moon, mars) that was clicked: Bevy's camera is already going there.
 */
export async function mountCrewBevy(host: HTMLElement, modelJson: string, onPick: (id: string | null) => void, onFatal?: (why: string) => void, onGrid?: (name: CrewGrid) => void): Promise<CrewHandle> {
    if (!webgl2Available()) throw new Error('webgl2 unavailable');
    const gen = ++generation;
    supersede?.();
    const mod = await loadModule();
    const isLive = (): boolean => gen === generation;
    if (!isLive()) throw new Error(SUPERSEDED);
    const box = bevyShell();
    box.style.position = 'absolute';
    host.appendChild(box);
    let resolveReady!: () => void;
    let rejectReady!: (e: Error) => void;
    let resolveCrew!: () => void;
    let rejectCrew!: (e: Error) => void;
    let mounted = false;
    const ready = new Promise<void>((res, rej) => { resolveReady = res; rejectReady = rej; });
    const crewReady = new Promise<void>((res, rej) => { resolveCrew = res; rejectCrew = rej; });
    // it may be rejected (superseded, a panic) before it is awaited; the await below still sees it
    crewReady.catch(() => undefined);
    ready.catch(() => undefined);
    supersede = () => { const e = new Error(SUPERSEDED); rejectReady(e); rejectCrew(e); };
    const leave = (): void => { box.remove(); box.style.position = 'fixed'; box.hidden = false; };
    const stop = (): void => { try { mod.set_paused(true); } catch { /* the app is gone already */ } leave(); };
    const fatal = (why: string): void => {
        if (!isLive()) return;
        generation++; // nothing of this mount may act any more
        leave();
        if (mounted) onFatal?.(why); else { const e = new Error(`bevy: ${why}`); rejectReady(e); rejectCrew(e); }
    };
    const callbacks = {
        onPick: () => {},
        onFocusLabel: () => {},
        onFocusGrid: () => {},
        renderSign: signPixels,
        // the crew viewer's labels: a dot at the anchor, the name beside it with a dark halo
        renderLabel: (text: string, size: number, color: string) => pixels(drawCrewLabel(text, size, color)),
        onReady: () => resolveReady(),
        onFatal: fatal,
        onCrewPick: (id: unknown) => { if (isLive()) onPick(typeof id === 'string' ? id : null); },
        onCrewGrid: (name: unknown) => { const g = gridTarget(name); if (isLive() && g !== null) onGrid?.(g); },
        onCrewReady: (ok: unknown) => { if (ok === true) resolveCrew(); else rejectCrew(new Error('bevy: the crew model was refused')); },
    };
    try {
        // the app's first frame (immediate if Bevy ran earlier on the page), then the crew view built and drawn
        await firstFrame((async () => {
            mod.start(`#${CANVAS_ID}`, callbacks);
            await ready;
            if (!isLive()) throw new Error(SUPERSEDED);
            mod.set_crew_model(modelJson);
            await crewReady;
        })());
    } catch (e) {
        if (isLive()) { generation++; stop(); }
        throw e;
    }
    if (!isLive()) throw new Error(SUPERSEDED);
    mounted = true;
    // Earth below the station, in the crew view as on the ring station (the browser decodes the JPEG)
    sendEarth(mod, isLive);
    /** A call into the app after mounting threw (an old bundle, a dead app): stop it and fall back. */
    const guard = (f: () => void): void => {
        if (!isLive()) return;
        try { f(); } catch (e) { const why = e instanceof Error ? e.message : String(e); generation++; stop(); onFatal?.(why); }
    };
    return {
        camera: (name: CameraPreset) => guard(() => { mod.crew_camera(name); }),
        labels: (on: boolean) => guard(() => { mod.crew_labels?.(on); }),
        grid: (name: CrewGrid) => guard(() => { mod.crew_grid?.(name); }),
        pan: (dx: number, dy: number) => guard(() => { mod.crew_pan?.(dx, dy); }),
        show: (on: boolean) => guard(() => {
            box.hidden = !on;
            // set_paused(true) also drops the callbacks; start() puts them back and resumes
            if (on) { mod.start(`#${CANVAS_ID}`, callbacks); mod.crew_select(); } else mod.set_paused(true);
        }),
        dispose: () => {
            if (!isLive()) return;
            generation++;
            try { mod.crew_close(); } catch { /* an old or dead app: it is paused and removed below */ }
            stop();
        },
    };
}
