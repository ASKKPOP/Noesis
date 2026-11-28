/**
 * GridStationStore — the Grid Station View's live data (D-V3-46), as a subscribe/getSnapshot store
 * for useSyncExternalStore: the crew's published Grid (fetched once, on first subscribe) and the map
 * state, which changes only through applyViewerEvent (P-GRIDMAP-01/02) as the embedded viewer posts.
 * No React import; SSR-safe (nothing touches window until a client subscribes).
 */

import {
    applyViewerEvent,
    INITIAL_MAP_STATE,
    parseGridData,
    parseRoomSales,
    type GridData,
    type MapState,
    type RoomSale,
} from '@/components/worldmap/grid-model';

export type GridLoad = { kind: 'loading' } | { kind: 'ok'; data: GridData } | { kind: 'none'; why: string };
/** The registry's word on each room; null until loaded, or when the feed cannot be read. */
export type GridStationSnapshot = { load: GridLoad; map: MapState; sales: Map<string, RoomSale> | null };

export class GridStationStore {
    private snap: GridStationSnapshot = { load: { kind: 'loading' }, map: INITIAL_MAP_STATE, sales: null };
    private readonly listeners = new Set<() => void>();
    private started = false;
    private frame: Window | null = null;

    constructor(
        private readonly grid: string,
        private readonly base: string,
        /** The Grid API origin (the parcel registry); '' = do not read it. */
        private readonly gridOrigin: string = '',
        private readonly fetchFn: typeof fetch = (...a) => fetch(...a),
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

    /** Ask the viewer to open a parcel (or the overview), same origin only. */
    post(msg: unknown): void {
        if (this.frame && typeof window !== 'undefined') this.frame.postMessage(msg, window.location.origin);
    }

    private set(next: Partial<GridStationSnapshot>): void {
        const s = { ...this.snap, ...next };
        if (s.load === this.snap.load && s.map === this.snap.map && s.sales === this.snap.sales) return;
        this.snap = s;
        for (const l of this.listeners) l();
    }

    private onMessage = (e: MessageEvent): void => {
        const map = applyViewerEvent(
            this.snap.map,
            { origin: e.origin, fromViewer: this.frame !== null && e.source === this.frame, data: e.data },
            window.location.origin,
        );
        this.set({ map });
    };

    /** The parcel registry's feed, per room. A failure leaves `sales` null (the map then shows no prices). */
    private async loadSales(): Promise<void> {
        if (!this.gridOrigin) return;
        try {
            const r = await this.fetchFn(`${this.gridOrigin}/api/v1/civic/parcels`, { cache: 'no-store' });
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            this.set({ sales: parseRoomSales(await r.json()) });
        } catch (e) {
            console.warn('[grid-station] parcel registry feed unavailable:', e instanceof Error ? e.message : e);
        }
    }

    private async load(): Promise<void> {
        try {
            const r = await this.fetchFn(`${this.base}/data/${this.grid}.json`, { cache: 'no-store' });
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            const d = parseGridData(await r.json());
            this.set({ load: d ? { kind: 'ok', data: d } : { kind: 'none', why: 'The published Grid data is not in a format this map reads.' } });
        } catch {
            this.set({ load: { kind: 'none', why: `Grid ${this.grid} has not been published yet.` } });
        }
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
