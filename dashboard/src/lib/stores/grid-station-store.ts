/**
 * GridStationStore — the Grid Station View's live data (D-V3-46), as a subscribe/getSnapshot store
 * for useSyncExternalStore: the crew's published Grid (fetched once, on first subscribe), the map
 * state, which changes only through applyViewerEvent (P-GRIDMAP-01/02) as the embedded viewer posts,
 * and which renderer draws the outside (crew-view.ts, P-CREWVIEW-01/02): Bevy (D-V3-45) once it has
 * mounted in the box the page hands over (setBevyHost), the viewer's three.js otherwise.
 * No React import; SSR-safe (nothing touches window until a client subscribes).
 */

import {
    applyViewerEvent,
    enterMessage,
    pauseMessage,
    INITIAL_MAP_STATE,
    parseGridData,
    parseRoomOccupants,
    parseRoomSales,
    type GridData,
    type MapState,
    type RoomSale,
} from '@/components/worldmap/grid-model';
import { parseCrewModel, type CrewModel } from '@/components/worldmap/crew-layout';
import { bevyShown, INITIAL_OUTSIDE, outsideStep, type OutsideEvent, type OutsideState } from '@/components/worldmap/crew-view';
import { isSuperseded, mountCrewBevy, rendererChoice, type CameraPreset, type CrewHandle } from '@/components/worldmap/orbital-bevy';
import { gridTarget, type CrewGrid } from '@/components/worldmap/crew-grids';

export type GridLoad = { kind: 'loading' } | { kind: 'ok'; data: GridData } | { kind: 'none'; why: string };
/** `sales`: the registry's word on each room; null until loaded, or when the feed cannot be read. */
export type GridStationSnapshot = { load: GridLoad; map: MapState; sales: Map<string, RoomSale> | null; occupants: Map<string, number> | null; outside: OutsideState; camera: CameraPreset; labels: boolean; grid: CrewGrid };
export type MountCrew = (host: HTMLElement, modelJson: string, onPick: (id: string | null) => void, onFatal: (why: string) => void, onGrid: (name: CrewGrid) => void) => Promise<CrewHandle>;

export class GridStationStore {
    private snap: GridStationSnapshot = { load: { kind: 'loading' }, map: INITIAL_MAP_STATE, sales: null, occupants: null, outside: INITIAL_OUTSIDE, camera: 'overview', labels: true, grid: 'genesis' };
    private readonly listeners = new Set<() => void>();
    private started = false;
    private frame: Window | null = null;
    private crew: CrewModel | null = null;
    private host: HTMLElement | null = null;
    private handle: CrewHandle | null = null;
    private mounting: HTMLElement | null = null;
    private shown: boolean | null = null;
    /** What the viewer was last told: its render loop paused (Bevy draws the outside) or not. */
    private viewerPaused = false;

    constructor(
        private readonly grid: string,
        private readonly base: string,
        /** The Grid API origin (the parcel registry); '' = do not read it. */
        private readonly gridOrigin: string = '',
        private readonly fetchFn: typeof fetch = (...a) => fetch(...a),
        private readonly mountFn: MountCrew = mountCrewBevy,
    ) {}

    subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener);
        if (!this.started && typeof window !== 'undefined') {
            this.started = true;
            window.addEventListener('message', this.onMessage);
            void this.load();
            void this.loadSales();
        }
        return (): void => {
            this.listeners.delete(listener);
            if (this.listeners.size === 0 && this.started && typeof window !== 'undefined') {
                window.removeEventListener('message', this.onMessage);
                this.started = false;
            }
        };
    };

    getSnapshot = (): GridStationSnapshot => this.snap;

    /** The iframe's window: only messages from it are the viewer's. */
    setFrame(w: Window | null): void {
        this.frame = w;
    }

    /** The box Bevy draws the outside into (a ref callback); null when it leaves the page. */
    setBevyHost = (el: HTMLElement | null): void => {
        if (el === this.host) return;
        this.host = el;
        if (el) { this.tryMount(); return; }
        this.handle?.dispose();
        this.handle = null;
        this.shown = null;
        this.step({ type: 'detached' });
    };

    /** Ease Bevy's camera to a preset (the viewer's Overview, Along the spine, With Earth, Close to wing A). */
    cameraPreset = (name: CameraPreset): void => {
        this.handle?.camera(name);
        this.set({ camera: name, grid: 'genesis' }); // the presets are Genesis's
    };

    /**
     * The map's Grid buttons (P-CREWGRIDS-01): Moon or Mars eases Bevy's camera to that forming Grid,
     * Genesis returns to the overview; any other input changes nothing.
     */
    goToGrid = (name: unknown): void => {
        const g = gridTarget(name);
        if (g === null) return;
        if (g === 'genesis') { this.cameraPreset('overview'); return; }
        this.handle?.grid(g);
        this.set({ grid: g });
    };

    /** Name labels in Bevy on or off (the viewer's Labels button). */
    toggleLabels = (): void => {
        const on = !this.snap.labels;
        this.handle?.labels(on);
        this.set({ labels: on });
    };

    /** Ask the viewer to open a parcel (or the overview), same origin only. */
    post(msg: unknown): void {
        if (this.frame && typeof window !== 'undefined') this.frame.postMessage(msg, window.location.origin);
    }

    private set(next: Partial<GridStationSnapshot>): void {
        const s = { ...this.snap, ...next };
        if (s.load === this.snap.load && s.map === this.snap.map && s.sales === this.snap.sales && s.occupants === this.snap.occupants && s.outside === this.snap.outside && s.camera === this.snap.camera && s.labels === this.snap.labels && s.grid === this.snap.grid) return;
        this.snap = s;
        // Bevy draws only while it shows (a room open in the viewer hides it)
        const show = bevyShown(s.outside);
        if (this.handle && show !== this.shown) { this.shown = show; this.handle.show(show); }
        // one renderer draws: the viewer's loop is paused exactly while Bevy shows the outside
        if (show !== this.viewerPaused) { this.viewerPaused = show; this.post(pauseMessage(show)); }
        for (const l of this.listeners) l();
    }

    private step(e: OutsideEvent): void {
        const { s, open } = outsideStep(this.snap.outside, e);
        this.set({ outside: s });
        if (open !== null) this.post(enterMessage(open));
    }

    private onMessage = (e: MessageEvent): void => {
        const map = applyViewerEvent(
            this.snap.map,
            { origin: e.origin, fromViewer: this.frame !== null && e.source === this.frame, data: e.data },
            window.location.origin,
        );
        if (map === this.snap.map) return;
        const reloaded = map.parcels !== this.snap.map.parcels; // a (re)loaded viewer starts unpaused
        this.set({ map });
        if (reloaded && this.viewerPaused) this.post(pauseMessage(true));
        this.step({ type: 'map', inside: map.inside, enterable: map.parcels });
    };

    private tryMount(): void {
        const host = this.host;
        if (!host || !this.crew || this.handle || this.mounting === host || this.snap.outside.renderer === 'three') return;
        if (typeof window !== 'undefined' && rendererChoice(window.location.search) === 'three') { this.fail('?renderer=three'); return; }
        this.mounting = host;
        this.mountFn(host, JSON.stringify(this.crew), (id) => this.step({ type: 'pick', id }), (why) => {
            this.handle = null; // it has stopped and left the page
            this.fail(`the Bevy app stopped (${why})`);
        }, (g) => {
            // a click on a forming Grid in Bevy: its camera is already going there (the click told the page empty space first)
            if (this.handle === null || !bevyShown(this.snap.outside)) return; // as a pick: only on a showing Bevy
            if (g === 'genesis') this.set({ camera: 'overview', grid: 'genesis' }); else this.set({ grid: g });
        }).then(
            (h) => {
                if (this.mounting === host) this.mounting = null;
                if (this.host !== host || this.handle || this.snap.outside.renderer === 'three') { h.dispose(); return; } // gone, or replaced, meanwhile
                this.handle = h;
                this.shown = null;
                // the settings chosen before this mount
                if (this.snap.grid !== 'genesis') h.grid(this.snap.grid);
                else if (this.snap.camera !== 'overview') h.camera(this.snap.camera);
                if (!this.snap.labels) h.labels(false);
                this.step({ type: 'mounted' });
            },
            (e: unknown) => {
                if (this.mounting === host) this.mounting = null;
                // a mount that lost to a newer one, or whose box has left the page, says nothing about Bevy
                if (isSuperseded(e) || this.host !== host) return;
                this.fail(e instanceof Error ? e.message : String(e));
            },
        );
    }

    /** Bevy cannot run on this page: the viewer draws the outside from now on. Says why, once. */
    private fail(reason: string): void {
        if (this.snap.outside.renderer !== 'three') console.info(`[grid-station] three.js fallback: ${reason}`);
        this.handle?.dispose();
        this.handle = null;
        this.step({ type: 'failed' });
    }

    /** The parcel registry's feed, per room. A failure leaves `sales` null (the map then shows no prices). */
    private async loadSales(): Promise<void> {
        if (!this.gridOrigin) return;
        try {
            const r = await this.fetchFn(`${this.gridOrigin}/api/v1/civic/parcels`, { cache: 'no-store' });
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            const feed: unknown = await r.json();
            this.set({ sales: parseRoomSales(feed), occupants: parseRoomOccupants(feed) });
        } catch (e) {
            console.warn('[grid-station] parcel registry feed unavailable:', e instanceof Error ? e.message : e);
        }
    }

    private async load(): Promise<void> {
        try {
            const r = await this.fetchFn(`${this.base}/data/${this.grid}.json`, { cache: 'no-store' });
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            const raw: unknown = await r.json();
            const d = parseGridData(raw);
            this.crew = d ? parseCrewModel(raw) : null;
            this.set({ load: d ? { kind: 'ok', data: d } : { kind: 'none', why: 'The published Grid data is not in a format this map reads.' } });
        } catch {
            this.set({ load: { kind: 'none', why: `Grid ${this.grid} has not been published yet.` } });
        }
        // the outside in Bevy needs the crew's geometry; without it the viewer draws it
        if (this.crew) this.tryMount(); else this.fail('the published Grid has no geometry this view reads');
    }
}

const stores = new Map<string, GridStationStore>();

/** One store per Grid, base and Grid API origin. */
export function gridStationStore(grid: string, base: string, gridOrigin = ''): GridStationStore {
    const k = `${base}|${grid}|${gridOrigin}`;
    let s = stores.get(k);
    if (!s) {
        s = new GridStationStore(grid, base, gridOrigin);
        stores.set(k, s);
    }
    return s;
}

/** Tests only: forget every store (each test starts from a fresh fetch). */
export function resetGridStationStores(): void {
    stores.clear();
}
