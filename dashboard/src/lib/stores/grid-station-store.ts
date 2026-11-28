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
    type GridData,
    type MapState,
} from '@/components/worldmap/grid-model';

export type GridLoad = { kind: 'loading' } | { kind: 'ok'; data: GridData } | { kind: 'none'; why: string };
export type GridStationSnapshot = { load: GridLoad; map: MapState };

export class GridStationStore {
    private snap: GridStationSnapshot = { load: { kind: 'loading' }, map: INITIAL_MAP_STATE };
    private readonly listeners = new Set<() => void>();
    private started = false;
    private frame: Window | null = null;

    constructor(
        private readonly grid: string,
        private readonly base: string,
        private readonly fetchFn: typeof fetch = (...a) => fetch(...a),
    ) {}

    subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener);
        if (!this.started && typeof window !== 'undefined') {
            this.started = true;
            window.addEventListener('message', this.onMessage);
            void this.load();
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
        if (s.load === this.snap.load && s.map === this.snap.map) return;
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

/** One store per Grid and base. */
export function gridStationStore(grid: string, base: string): GridStationStore {
    const k = `${base}|${grid}`;
    let s = stores.get(k);
    if (!s) {
        s = new GridStationStore(grid, base);
        stores.set(k, s);
    }
    return s;
}

/** Tests only: forget every store (each test starts from a fresh fetch). */
export function resetGridStationStores(): void {
    stores.clear();
}
