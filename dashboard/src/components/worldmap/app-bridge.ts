/**
 * The map inside the Nous app (D-APP-11). When the Nous for Mac app opens the map (`?app=1`, and the app's
 * `nous` message handler is there), the page hides its own side panel; the app draws the panel itself, like
 * its Chat panel. The page sends the app what the panel shows (`appMapState`) and takes back what the
 * person pressed (`parseAppCommand`). Both are pure; P-APPMAP-01 and P-APPMAP-02.
 */

import type { GridStationSnapshot } from '@/lib/stores/grid-station-store';
import type { BorderSnapshot } from '@/lib/stores/border-store';
import { cameraPresets, type CameraPreset } from './orbital-bevy';
import { CREW_GRIDS, formingText, gridLabel, type CrewGrid } from './crew-grids';
import { insideOpen } from './border-state';
import { occupantText, saleText, wingSummary } from './grid-model';
import { parseCensus, parseLaws, type CivicFacts } from './civic-facts';

export type AppMapState = {
    v: 1;
    grid: string;
    load: 'loading' | 'ok' | 'none';
    why: string | null;
    commit: string | null;
    checks: { total: number; failed: number } | null;
    wings: { id: string; zone: string; parcels: number; built: number; buildYourself: number }[];
    border: {
        at: string;
        status: string;
        polis: string | null;
        description: string | null;
        nous: number | null;
        laws: string[];
        zones: string[];
        land: { parcels: number; built: number; forSale: number } | null;
        canShow: boolean;
        search: { q: string; laws: string[]; zones: string[]; nous: string[] } | null;
    };
    passed: boolean;
    rooms: { id: string; label: string }[];
    inside: string | null;
    renderer: string;
    camera: CameraPreset | null;
    cameras: { key: CameraPreset; label: string }[];
    grids: { id: CrewGrid; label: string }[];
    aim: CrewGrid;
    forming: string | null;
    labels: boolean;
    picked: string | null;
    /** The crew's last land and its checks, with the Grid's own land counts. */
    build: { landedAt: string | null; commit: string | null; checks: number | null; failed: number | null; parcels: number | null; built: number | null; forSale: number | null };
    facts: CivicFacts;
};

export const NO_FACTS: CivicFacts = { population: null, police: null, laws: null };

/** The viewer's camera button names (scene.js camItems). */
export function cameraLabel(k: CameraPreset, wing: string | undefined): string {
    if (k.startsWith('wing:')) return `Close to wing ${k.slice(5)}`;
    return k === 'overview' ? 'Overview' : k === 'spine' ? 'Along the spine' : k === 'earth' ? 'With Earth' : k === 'dock' ? 'Arrival dock' : `Close to wing ${wing ?? ''}`;
}

/**
 * P-APPMAP-01: what the app's panel shows — the same facts as the web panel. Rooms are listed only past the
 * border, and only rooms the border opens; the camera controls exposed by the current renderer.
 */
export function appMapState(s: GridStationSnapshot, b: BorderSnapshot, grid: string, status: string, facts: CivicFacts = NO_FACTS, desktop = false): AppMapState {
    const passed = insideOpen(s.border);
    const ok = s.load.kind === 'ok' ? s.load.data : null;
    const enterable = new Set(s.rooms);
    const bevy = s.outside.renderer === 'bevy';
    const info = b.info.kind === 'ok' ? b.info.data : null;
    const hits = b.search.kind === 'ok' ? b.search.data : null;
    return {
        v: 1,
        grid,
        load: s.load.kind,
        why: s.load.kind === 'none' ? s.load.why : null,
        commit: ok ? ok.commit.slice(0, 7) : null,
        checks: ok ? { total: ok.checker.total, failed: ok.checker.failed } : null,
        wings: ok ? wingSummary(ok.model).map(({ id, zone, parcels, built, buildYourself }) => ({ id, zone, parcels, built: passed ? built : 0, buildYourself })) : [],
        border: {
            at: b.state.at,
            status,
            polis: info?.polis ?? null,
            description: info?.description ?? null,
            nous: info ? info.nousCount : null,
            laws: info ? [...info.laws] : [],
            zones: info ? [...info.zones] : [],
            land: info ? { ...info.land } : null,
            canShow: b.state.at === 'center' || b.state.at === 'refused' || b.state.at === 'signin',
            search: hits ? { q: hits.q, laws: [...hits.laws], zones: [...hits.zones], nous: [...hits.nous] } : null,
        },
        passed,
        rooms: ok && passed
            ? ok.model.parcels.filter((p) => enterable.has(p.id)).map((p) => ({
                id: p.id,
                label: [p.id, p.offer ? p.offer.replace('_', '-') : p.zone, saleText(s.sales?.get(p.id)), occupantText(s.occupants?.get(p.id))].filter(Boolean).join(' · '),
            }))
            : [],
        inside: s.map.inside,
        renderer: s.outside.renderer,
        camera: (bevy || desktop) && s.grid === 'genesis' ? s.camera : null,
        cameras: (bevy || desktop) && ok ? cameraPresets(ok.model.wings.map((w) => w.id), bevy).map((k) => ({ key: k, label: cameraLabel(k, ok.model.wings[0]?.id) })) : [],
        grids: bevy || desktop ? CREW_GRIDS.map((g) => ({ id: g, label: gridLabel(g) })) : [],
        aim: s.grid,
        forming: formingText(s.grid),
        labels: s.labels,
        picked: s.outside.picked,
        build: {
            landedAt: ok ? ok.publishedAt : null,
            commit: ok ? ok.commit.slice(0, 7) : null,
            checks: ok ? ok.checker.total : null,
            failed: ok ? ok.checker.failed : null,
            parcels: info ? info.land.parcels : null,
            built: info ? info.land.built : null,
            forSale: info ? info.land.forSale : null,
        },
        facts,
    };
}

export type AppCommand =
    | { do: 'camera'; key: CameraPreset }
    | { do: 'grid'; id: CrewGrid }
    | { do: 'labels' }
    | { do: 'enter'; room: string | null }
    | { do: 'show' }
    | { do: 'search'; q: string };

/**
 * P-APPMAP-02: a command from the app, or null. Only the panel's own buttons: a camera the panel offers, one of
 * the crew's Grids, a room the border has opened (or the overview), the border's Show-your-DID, and a search of at
 * most 80 characters. Anything else — another key, an unknown room, a wrong type — is refused.
 */
export function parseAppCommand(x: unknown, rooms: readonly string[], cameras: readonly CameraPreset[]): AppCommand | null {
    if (typeof x !== 'object' || x === null || Array.isArray(x)) return null;
    const c = x as Record<string, unknown>;
    switch (c.do) {
        case 'camera':
            return (cameras as readonly unknown[]).includes(c.key) ? { do: 'camera', key: c.key as CameraPreset } : null;
        case 'grid':
            return (CREW_GRIDS as readonly unknown[]).includes(c.id) ? { do: 'grid', id: c.id as CrewGrid } : null;
        case 'labels':
            return { do: 'labels' };
        case 'enter':
            if (c.room === null) return { do: 'enter', room: null };
            return typeof c.room === 'string' && rooms.includes(c.room) ? { do: 'enter', room: c.room } : null;
        case 'show':
            return { do: 'show' };
        case 'search':
            return typeof c.q === 'string' && c.q.length <= 80 ? { do: 'search', q: c.q } : null;
        default:
            return null;
    }
}

type Handler = { postMessage(m: unknown): void };
type AppWindow = Window & { webkit?: { messageHandlers?: { nous?: Handler } }; __nousMap?: { command(c: unknown): void } };

/** True when the Nous app opened this page: `?app=1` and its message handler. A browser never has the handler. */
export function inApp(w: Window | undefined = typeof window === 'undefined' ? undefined : window): boolean {
    if (!w) return false;
    const aw = w as AppWindow;
    return new URLSearchParams(w.location.search).get('app') === '1' && typeof aw.webkit?.messageHandlers?.nous?.postMessage === 'function';
}

type Stores = {
    grid: { subscribe(l: () => void): () => void; getSnapshot(): GridStationSnapshot; cameraPreset(k: CameraPreset): void; goToGrid(g: unknown): void; toggleLabels(): void; enter(p: string | null): void };
    border: { subscribe(l: () => void): () => void; getSnapshot(): BorderSnapshot; show(): void; search(q: string): void };
};

/** How often the panel's population, laws and Police are read again. */
const FACTS_MS = 30_000;

type BorderWatch = { subscribe(l: () => void): () => void; getSnapshot(): BorderSnapshot };

/**
 * Reads the Grid's population, Police and law book now, every FACTS_MS, and again whenever the person passes (or
 * leaves) the border — the law book is read past the border, with the person's pass. Calls `onFacts` with each
 * reading; returns the way to stop.
 */
export function watchFacts(border: BorderWatch, gridOrigin: string, onFacts: (f: CivicFacts) => void): () => void {
    const read = async (path: string, credentials: RequestCredentials): Promise<unknown> => {
        try {
            const r = await fetch(`${gridOrigin}${path}`, { cache: 'no-store', credentials });
            return r.ok ? await r.json() : null;
        } catch {
            return null;
        }
    };
    let stopped = false;
    const readFacts = async () => {
        // the census is public; the law book is read past the border, with the person's pass
        const [map, st, laws] = await Promise.all([read('/api/v1/system/map', 'omit'), read('/api/v1/grid/status', 'omit'), read('/api/v1/governance/laws', 'include')]);
        if (stopped) return;
        onFacts({ ...parseCensus(map, st), laws: parseLaws(laws) });
    };
    const timer = setInterval(() => void readFacts(), FACTS_MS);
    let at = border.getSnapshot().state.at;
    const off = border.subscribe(() => {
        const now = border.getSnapshot().state.at;
        if (now !== at) { at = now; void readFacts(); } // passing (or leaving) the border opens (or closes) the law book
    });
    void readFacts();
    return () => { stopped = true; clearInterval(timer); off(); };
}

/** Wires the page to the app while it is open; returns the way to unwire it. */
export function connectApp(stores: Stores, grid: string, status: (b: BorderSnapshot) => string, gridOrigin = ''): () => void {
    const aw = window as AppWindow;
    const handler = aw.webkit?.messageHandlers?.nous;
    if (!handler) return () => {};
    let last = '';
    let facts: CivicFacts = NO_FACTS;
    const send = () => {
        const msg = JSON.stringify(appMapState(stores.grid.getSnapshot(), stores.border.getSnapshot(), grid, status(stores.border.getSnapshot()), facts, true));
        if (msg === last) return;
        last = msg;
        handler.postMessage(msg);
    };
    aw.__nousMap = {
        command(x: unknown) {
            const s = stores.grid.getSnapshot();
            const c = parseAppCommand(x, s.rooms, s.load.kind === 'ok' ? cameraPresets(s.load.data.model.wings.map((w) => w.id), s.outside.renderer === 'bevy') : []);
            if (!c) return;
            if (c.do === 'camera') stores.grid.cameraPreset(c.key);
            else if (c.do === 'grid') stores.grid.goToGrid(c.id);
            else if (c.do === 'labels') stores.grid.toggleLabels();
            else if (c.do === 'enter') stores.grid.enter(c.room);
            else if (c.do === 'show') stores.border.show();
            else stores.border.search(c.q);
        },
    };
    const a = stores.grid.subscribe(send);
    const b = stores.border.subscribe(send);
    send();
    const stopFacts = watchFacts(stores.border, gridOrigin, (f) => { facts = f; send(); });
    return () => { stopFacts(); a(); b(); delete aw.__nousMap; };
}
