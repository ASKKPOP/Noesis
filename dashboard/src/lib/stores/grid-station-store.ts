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
    joinInside,
    parseGridData,
    parseInsideData,
    parseRoomOccupants,
    parseRoomSales,
    type GridData,
    type GridInterior,
    type MapState,
    type RoomSale,
} from '@/components/worldmap/grid-model';
import { parseCrewModel, type CrewModel } from '@/components/worldmap/crew-layout';
import { bevyShown, INITIAL_OUTSIDE, outsideStep, type OutsideEvent, type OutsideState } from '@/components/worldmap/crew-view';
import { isSuperseded, mountCrewBevy, rendererChoice, type CameraPreset, type CrewHandle } from '@/components/worldmap/orbital-bevy';
import { gridLabel, gridTarget, type CrewGrid } from '@/components/worldmap/crew-grids';
import { keyDir, mapOwnsKey, panDrag, PanHold, realClock, type PanDir, type Schedule } from '@/components/worldmap/map-pan';
import { acceptsBoardIntent, BOARD_ROOM } from '@/components/worldmap/board-intent';
import { insideOpen, INITIAL_BORDER, roomsOpen, type BorderState } from '@/components/worldmap/border-state';
import { BorderStore, borderStore, resetBorderStores, type BorderSource } from './border-store';
import { cameraLabel, inApp } from '@/components/worldmap/app-bridge';

export type GridLoad = { kind: 'loading' } | { kind: 'ok'; data: GridData } | { kind: 'none'; why: string };
/**
 * D-V3-48: the crew's inside file (`<grid>.inside.json`). `closed`: the border has not let the person in, so
 * it is not asked for; `absent`: there is none (a one-file publish from before the split: the open file
 * already holds every interior, as before); `refused`: the web server said no (back to the Center);
 * `unreadable`: it could not be read or is not the open file's build.
 */
export type InsideLoad = 'closed' | 'loading' | 'ok' | 'absent' | 'refused' | 'unreadable';
/** `sales`: the registry's word on each room; null until loaded, or when the feed cannot be read. */
/**
 * `border`: the person's place at the Immigration Center (border-state.ts); `rooms`: the rooms the map may
 * open now (roomsOpen, P-IMMMAP-01); `viewKey`: changes whenever the inside opens or closes, so the page
 * reloads the crew viewer, which then reads (or no longer has) the inside file.
 */
export type GridStationSnapshot = { boardOpen?: boolean; load: GridLoad; map: MapState; sales: Map<string, RoomSale> | null; occupants: Map<string, number> | null; outside: OutsideState; camera: CameraPreset; labels: boolean; quality: ViewQuality; grid: CrewGrid; border: BorderState; rooms: readonly string[]; inside: InsideLoad; viewKey: number };
/** How finely the crew viewer draws (its High quality / Light buttons; it remembers the choice in localStorage). */
export type ViewQuality = 'high' | 'light';
export type MountCrew = (host: HTMLElement, modelJson: string, onPick: (id: string | null) => void, onFatal: (why: string) => void, onGrid: (name: CrewGrid) => void) => Promise<CrewHandle>;

export class GridStationStore {
    // The desktop starts above Earth. The browser starts at the Immigration Center.
    private snap: GridStationSnapshot = { load: { kind: 'loading' }, map: INITIAL_MAP_STATE, sales: null, occupants: null, outside: INITIAL_OUTSIDE, camera: inApp() ? 'earth' : 'dock', labels: true, quality: storedQuality(), grid: 'genesis', border: INITIAL_BORDER, rooms: [], inside: 'closed', viewKey: 0 };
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
    /** The open file's data (the inside file's interiors are joined onto it only while the inside is open). */
    private openData: GridData | null = null;
    private insideRooms: GridInterior[] | null = null;
    private insideSeq = 0;
    private readonly border: BorderSource;
    private unsubBorder: (() => void) | null = null;
    private readonly hold: PanHold;

    constructor(
        private readonly grid: string,
        private readonly base: string,
        /** The Grid API origin (the parcel registry); '' = do not read it. */
        private readonly gridOrigin: string = '',
        private readonly fetchFn: typeof fetch = (...a) => fetch(...a),
        private readonly mountFn: MountCrew = mountCrewBevy,
        /** The Grid's border; by default the real one on `gridOrigin`. */
        border?: BorderSource,
        /** The clock of the arrows' hold-to-repeat (map-pan.ts). */
        schedule: Schedule = realClock,
    ) {
        this.border = border ?? new BorderStore(gridOrigin, fetchFn);
        this.hold = new PanHold(this.pan, schedule);
    }

    subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener);
        if (!this.started && typeof window !== 'undefined') {
            this.started = true;
            window.addEventListener('message', this.onMessage);
            // the map's arrow keys (P-MAPCTL-03/04), anywhere on the page but in a text field
            window.addEventListener('keydown', this.onKeyDown);
            window.addEventListener('keyup', this.onKeyUp);
            window.addEventListener('blur', this.onLetGo);
            document.addEventListener('visibilitychange', this.onVisibility);
            this.unsubBorder = this.border.subscribe(this.onBorder);
            this.onBorder();
            void this.load();
        }
        return (): void => {
            this.listeners.delete(listener);
            if (this.listeners.size === 0 && this.started && typeof window !== 'undefined') {
                window.removeEventListener('message', this.onMessage);
                window.removeEventListener('keydown', this.onKeyDown);
                window.removeEventListener('keyup', this.onKeyUp);
                window.removeEventListener('blur', this.onLetGo);
                document.removeEventListener('visibilitychange', this.onVisibility);
                this.hold.release();
                this.unsubBorder?.();
                this.unsubBorder = null;
                this.started = false;
                this.closeBoard();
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

    /** Whether Bevy draws the outside. The Mac embed uses the crew viewer. */
    showsBevy(s: GridStationSnapshot): boolean {
        return bevyShown(s.outside);
    }

    /** Ease Bevy's camera to a preset (the viewer's Overview, Along the spine, With Earth, Close to wing A; Bevy's own arrival dock and the other wings). */
    cameraPreset = (name: CameraPreset): void => {
        this.handle?.camera(name);
        // the viewer's own camera button, when the viewer draws the outside (it has no arrival-dock or other-wing preset)
        this.set({ camera: name, grid: 'genesis' });
        if (!this.showsBevy(this.snap) && name !== 'dock' && !name.startsWith('wing:')) pressViewer(this.frame, 'gCam', cameraLabel(name, this.snap.load.kind === 'ok' ? this.snap.load.data.model.wings[0]?.id : undefined));
    };

    /**
     * The map's Grid buttons (P-CREWGRIDS-01): Moon or Mars eases Bevy's camera to that forming Grid,
     * Genesis returns to the overview; any other input changes nothing.
     */
    goToGrid = (name: unknown): void => {
        const g = gridTarget(name);
        if (g === null) return;
        if (g === 'genesis') { this.cameraPreset(inApp() ? 'earth' : 'overview'); return; }
        if (inApp()) {
            pressViewer(this.frame, 'gCam', gridLabel(g));
        } else {
            this.handle?.grid(g);
        }
        this.set({ grid: g });
    };

    /**
     * The map's arrows (map-pan.ts, P-MAPCTL-03): one step to whichever renderer draws the outside — Bevy while
     * it shows, else the crew's three.js viewer (same origin: its own `controls.panBy`, which does nothing while a
     * room is open). A viewer without it, or not yet loaded, is left as it is.
     */
    pan = (dir: PanDir): void => {
        const [dx, dy] = panDrag(dir);
        if (this.handle && this.showsBevy(this.snap)) { this.handle.pan(dx, dy); return; }
        viewerPanBy(this.frame)?.(dx, dy);
    };

    /** Hold an arrow (an on-screen button, P-MAPCTL-04): a step now, repeating until `panRelease`. */
    panPress = (dir: PanDir): void => this.hold.press(dir);
    /** Let go of `dir` (or of any arrow). */
    panRelease = (dir?: PanDir): void => this.hold.release(dir);

    private onKeyDown = (e: KeyboardEvent): void => {
        const d = keyDir(e.key);
        if (this.snap.boardOpen || d === null || !mapOwnsKey(e)) return;
        e.preventDefault(); // the page does not scroll
        if (!e.repeat || this.hold.current !== d) this.hold.press(d); // the pad repeats on its own clock, not the keyboard's
    };
    private onKeyUp = (e: KeyboardEvent): void => {
        const d = keyDir(e.key);
        if (d !== null) this.hold.release(d);
    };
    private onLetGo = (): void => this.hold.release();
    private onVisibility = (): void => { if (document.hidden) this.hold.release(); };

    /** Name labels in Bevy on or off (the viewer's Labels button). */
    toggleLabels = (): void => {
        const on = !this.snap.labels;
        this.handle?.labels(on);
        this.syncViewerLabels(on);
        this.set({ labels: on });
    };

    /** The viewer's High quality or Light (it draws the rooms always, and the outside when Bevy cannot). */
    setQuality = (q: ViewQuality): void => {
        if (q !== 'high' && q !== 'light') return;
        pressViewer(this.frame, 'gView', q === 'high' ? 'High quality' : 'Light');
        this.set({ quality: q });
    };

    /**
     * The viewer's page loaded (its iframe's load event, and again when it says it is ready): inside this map its
     * own control panel is hidden — the map's side panel (or the Nous app's) holds those controls — and it is
     * told the labels chosen here.
     */
    viewerLoaded = (): void => {
        hideViewerPanel(this.frame);
        if (inApp()) {
            const viewer = viewerDoc(this.frame)?.defaultView as (Window & {
                __gridScene?: { traffic?: { trafficLines?: { visible: boolean } } };
            }) | null;
            const lines = viewer?.__gridScene?.traffic?.trafficLines;
            if (lines) lines.visible = false;
            if (this.snap.grid === 'genesis') {
                pressViewer(this.frame, 'gCam', cameraLabel(this.snap.camera, this.crew?.wings[0]?.id));
            } else {
                pressViewer(this.frame, 'gCam', gridLabel(this.snap.grid));
            }
        }
        this.syncViewerLabels(this.snap.labels);
    };

    private syncViewerLabels(on: boolean): void {
        const b = viewerButton(this.frame, 'gView', 'Labels');
        if (b && (b.getAttribute('aria-pressed') === 'true') !== on) b.click();
    }

    /** Ask the viewer to open a room (or the overview): only a room the map may open now (P-IMMMAP-01). */
    enter = (parcel: string | null): void => {
        if (parcel !== null && !this.snap.rooms.includes(parcel)) return;
        this.post(enterMessage(parcel));
    };

    /** Ask the viewer something, same origin only. */
    post(msg: unknown): void {
        if (this.frame && typeof window !== 'undefined') this.frame.postMessage(msg, window.location.origin);
    }

    private set(next: Partial<GridStationSnapshot>): void {
        const s = { ...this.snap, ...next };
        if (s.boardOpen && (s.map.inside !== BOARD_ROOM || !insideOpen(s.border) || s.viewKey !== this.snap.viewKey)) s.boardOpen = false;
        if ((Object.keys(s) as (keyof GridStationSnapshot)[]).every((k) => s[k] === this.snap[k])) return;
        this.snap = s;
        // Bevy draws only while it shows (a room open in the viewer hides it)
        const show = this.showsBevy(s);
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

    closeBoard = (): void => this.set({ boardOpen: false });

    private onMessage = (e: MessageEvent): void => {
        const event = { origin: e.origin, fromViewer: this.frame !== null && e.source === this.frame, data: e.data };
        if (this.grid === 'genesis' && this.snap.map.grid === this.grid &&
            acceptsBoardIntent(event, window.location.origin, this.grid, this.snap.map.inside, insideOpen(this.snap.border))) {
            this.hold.release();
            this.set({ boardOpen: true });
            return;
        }
        const map = applyViewerEvent(
            this.snap.map,
            event,
            window.location.origin,
        );
        if (map === this.snap.map) return;
        const reloaded = map.parcels !== this.snap.map.parcels; // a (re)loaded viewer starts unpaused
        const rooms = roomsOpen(this.snap.border, map.parcels);
        this.set({ map, rooms: sameList(rooms, this.snap.rooms) ? this.snap.rooms : rooms });
        if (reloaded && this.viewerPaused) this.post(pauseMessage(true));
        if (reloaded) this.viewerLoaded();
        this.step({ type: 'map', inside: map.inside, enterable: this.snap.rooms });
        // a room the border does not let the map open (one the viewer opened on its own): back to the overview
        if (map.inside !== null && !this.snap.rooms.includes(map.inside)) this.post(enterMessage(null));
    };

    /**
     * The border changed (P-IMMMAP-01). Opening: the inside file is read and the viewer reloaded so it reads it
     * too. Closing (a pass that ended, any refusal): the inside rooms are dropped, the viewer reloaded without
     * them, and only the open rooms stay enterable — the Center panel shows, never a blank view.
     */
    private onBorder = (): void => {
        const border = this.border.getSnapshot().state;
        if (border === this.snap.border) return;
        const was = insideOpen(this.snap.border);
        const open = insideOpen(border);
        if (open === was) {
            this.set({ border });
            return;
        }
        this.insideSeq++;
        this.insideRooms = null;
        const rooms = roomsOpen(border, []);
        this.set({ border, rooms, map: INITIAL_MAP_STATE, inside: open ? 'loading' : 'closed', viewKey: this.snap.viewKey + 1, load: this.gridLoad(border), ...(open ? {} : { sales: null, occupants: null }) });
        this.step({ type: 'map', inside: null, enterable: rooms });
        if (open) { void this.loadInside(); void this.loadSales(); }
        else if (this.handle) { this.handle.camera('dock'); this.set({ camera: 'dock', grid: 'genesis' }); }
    };

    /** The open file's data, with the inside rooms joined on while the inside is open and they were read. */
    private gridLoad(border: BorderState = this.snap.border): GridLoad {
        if (!this.openData) return this.snap.load;
        const d = this.insideRooms && insideOpen(border) ? joinInside(this.openData, this.insideRooms) : this.openData;
        const cur = this.snap.load;
        return cur.kind === 'ok' && cur.data === d ? cur : { kind: 'ok', data: d };
    }

    private async loadInside(): Promise<void> {
        const seq = this.insideSeq;
        let next: InsideLoad = 'unreadable';
        let raw: unknown = null;
        try {
            const r = await this.fetchFn(`${this.base}/data/${this.grid}.inside.json`, { cache: 'no-store', credentials: 'same-origin' });
            if (r.status === 404) next = 'absent';
            else if (r.status === 401 || r.status === 403) next = 'refused';
            else if (r.ok) { raw = await r.json(); next = 'ok'; }
        } catch { /* unreadable */ }
        if (seq !== this.insideSeq) return; // the border changed meanwhile
        if (next === 'refused') { this.set({ inside: 'refused' }); this.border.insideRefused(); return; }
        if (next === 'ok') {
            await this.loaded; // the open file first: the inside file must be the same build
            if (seq !== this.insideSeq) return;
            const rooms = this.openData ? parseInsideData(raw, this.openData) : null;
            if (!rooms) next = 'unreadable';
            else this.insideRooms = rooms;
        }
        this.set({ inside: next });
        this.set({ load: this.gridLoad() });
    }

    private tryMount(): void {
        const host = this.host;
        if (!host || this.snap.outside.renderer === 'three') return;
        // WKWebView terminates the Bevy renderer for exceeding its memory limit.
        if (inApp()) { this.fail('Nous for Mac uses the crew viewer'); return; }
        if (!this.crew || this.handle || this.mounting === host) return;
        if (typeof window !== 'undefined') {
            const search = window.location.search;
            // The three.js browser default used to come from a redirect query parameter.
            const fallback = new URLSearchParams(search).get('app') === '1' ? 'bevy' : 'three';
            if (rendererChoice(search, fallback) === 'three') { this.fail('three.js selected'); return; }
        }
        this.mounting = host;
        this.mountFn(host, JSON.stringify(this.crew), (id) => this.step({ type: 'pick', id }), (why) => {
            this.handle = null; // it has stopped and left the page
            this.fail(`the Bevy app stopped (${why})`);
        }, (g) => {
            // a click on a forming Grid in Bevy: its camera is already going there (the click told the page empty space first)
            if (this.handle === null || !this.showsBevy(this.snap)) return; // as a pick: only on a showing Bevy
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

    /**
     * The parcel registry's feed, per room — an inside route (D-V3-48), so read only past the border, with the
     * pass (credentials), and a 401/403 sends the person back to the Center. Any other failure leaves `sales`
     * null (the map then shows no prices).
     */
    private async loadSales(): Promise<void> {
        if (!this.gridOrigin) return;
        const seq = this.insideSeq;
        try {
            const r = await this.fetchFn(`${this.gridOrigin}/api/v1/civic/parcels`, { cache: 'no-store', credentials: 'include' });
            if (seq !== this.insideSeq) return; // the border changed meanwhile
            if (r.status === 401 || r.status === 403) { this.border.insideRefused(); return; }
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            const feed: unknown = await r.json();
            if (seq !== this.insideSeq) return;
            this.set({ sales: parseRoomSales(feed), occupants: parseRoomOccupants(feed) });
        } catch (e) {
            console.warn('[grid-station] parcel registry feed unavailable:', e instanceof Error ? e.message : e);
        }
    }

    private loaded: Promise<void> = Promise.resolve();

    private load(): Promise<void> {
        this.loaded = this.loadOpen();
        return this.loaded;
    }

    private async loadOpen(): Promise<void> {
        try {
            const r = await this.fetchFn(`${this.base}/data/${this.grid}.json`, { cache: 'no-store' });
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            const raw: unknown = await r.json();
            const d = parseGridData(raw);
            this.crew = d ? parseCrewModel(raw) : null;
            this.openData = d;
            this.set({ load: d ? this.gridLoad() : { kind: 'none', why: 'The published Grid data is not in a format this map reads.' } });
        } catch {
            this.set({ load: { kind: 'none', why: `Grid ${this.grid} has not been published yet.` } });
        }
        // the outside in Bevy needs the crew's geometry; without it the viewer draws it
        if (this.crew) this.tryMount(); else this.fail('the published Grid has no geometry this view reads');
    }
}

const sameList = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

const stores = new Map<string, GridStationStore>();

/** One store per Grid, base and Grid API origin; the border is the one the page's panel shows (borderStore). */
export function gridStationStore(grid: string, base: string, gridOrigin = ''): GridStationStore {
    const k = `${base}|${grid}|${gridOrigin}`;
    let s = stores.get(k);
    if (!s) {
        s = new GridStationStore(grid, base, gridOrigin, undefined, undefined, borderStore(gridOrigin));
        stores.set(k, s);
    }
    return s;
}

/** Tests only: forget every store (each test starts from a fresh fetch). */
export function resetGridStationStores(): void {
    stores.clear();
    resetBorderStores();
}

/**
 * The crew viewer's own pan (scene.js `window.__gridScene.controls.panBy`), read from its window (same origin), or
 * null: not loaded yet, an older viewer, another origin.
 */
function viewerPanBy(w: Window | null): ((dx: number, dy: number) => void) | null {
    try {
        const scene: unknown = w ? Reflect.get(w, '__gridScene') : null;
        const controls: unknown = typeof scene === 'object' && scene !== null ? Reflect.get(scene, 'controls') : null;
        const panBy: unknown = typeof controls === 'object' && controls !== null ? Reflect.get(controls, 'panBy') : null;
        return typeof panBy === 'function' ? (dx, dy) => { panBy.call(controls, dx, dy); } : null;
    } catch {
        return null; // another origin: reading its window throws
    }
}

const QUALITY_KEY = 'gridView.quality'; // the crew viewer's own key (same origin): both read the one choice

function storedQuality(): ViewQuality {
    try {
        return typeof window !== 'undefined' && window.localStorage?.getItem(QUALITY_KEY) === 'light' ? 'light' : 'high';
    } catch {
        return 'high'; // private mode
    }
}

/** The viewer's document (same origin), or null: not loaded, another origin. */
function viewerDoc(w: Window | null): Document | null {
    try {
        return w?.document ?? null;
    } catch {
        return null;
    }
}

/** One of the viewer's own control buttons (`#gCam`, `#gView`), by its text; null when it has none. */
function viewerButton(w: Window | null, group: string, text: string): HTMLButtonElement | null {
    const box = viewerDoc(w)?.getElementById(group);
    if (!box) return null;
    for (const b of Array.from(box.querySelectorAll('button'))) if (b.textContent?.trim() === text) return b;
    return null;
}

/** Press a viewer control (it is hidden, but pressing it keeps the viewer's own state in step). */
function pressViewer(w: Window | null, group: string, text: string): void {
    viewerButton(w, group, text)?.click();
}

const PANEL_STYLE_ID = 'noesis-map-embed';
/** The viewer inside the map: no control panel, and its black space backdrop edge to edge (as Bevy draws it). */
const EMBED_CSS = 'body.embed .layout>.panel{display:none}body.embed .layout{grid-template-columns:minmax(0,1fr);margin:0}'
    + 'body.embed{background:#000}body.embed .wrap{max-width:none;padding:0}body.embed .view{border:0;border-radius:0;background:#000}body.embed canvas{height:100vh}';
/** Hide the viewer's own control panel while it is inside the map (it stays on the crew's /grids/ page), and let its backdrop fill the map. */
function hideViewerPanel(w: Window | null): void {
    const d = viewerDoc(w);
    if (!d?.head || !d.body?.classList.contains('embed') || d.getElementById(PANEL_STYLE_ID)) return;
    const st = d.createElement('style');
    st.id = PANEL_STYLE_ID;
    st.textContent = EMBED_CSS;
    d.head.appendChild(st);
}
