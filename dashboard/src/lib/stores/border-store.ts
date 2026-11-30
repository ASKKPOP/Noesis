/**
 * BorderStore — a Grid's Immigration Center as the map's first stop (D-V3-48), as a subscribe/getSnapshot
 * store for useSyncExternalStore. It reads the Center's open info wall and search (B4), asks pass/check
 * once on first subscribe (a pass the person already holds), sends "Show your DID" as
 * `POST /api/v1/immigration/admit {proof:{kind:'portal_session'}}` (the Portal session cookie is the proof,
 * B2), and keeps the state only through borderStep (P-IMMMAP-01). While the inside is open a clock ticks
 * once a second (the pass's time is up → back to the Center) and re-asks pass/check every minute (a pass
 * revoked or frozen since), so a pass that ends mid-visit returns the person to the Center panel. No React import; SSR-safe (nothing runs until a client subscribes).
 */

import { borderStep, insideOpen, INITIAL_BORDER, type BorderEvent, type BorderState } from '@/components/worldmap/border-state';

export type CenterInfo = {
    grid: string;
    polis: string | null;
    description: string | null;
    visibility: 'public' | 'private';
    laws: string[];
    zones: string[];
    land: { parcels: number; built: number; forSale: number };
    nousCount: number;
};
export type SearchHits = { q: string; laws: string[]; zones: string[]; nous: string[] };

export type Load<T> = { kind: 'idle' } | { kind: 'loading' } | { kind: 'ok'; data: T } | { kind: 'failed' };

export type BorderSnapshot = { state: BorderState; info: Load<CenterInfo>; search: Load<SearchHits> };

/** What the Grid Station store needs from the border: its state, and a way to say an inside read was refused. */
export interface BorderSource {
    subscribe(listener: () => void): () => void;
    getSnapshot(): BorderSnapshot;
    insideRefused(): void;
}

/** The clock the store ticks on while the inside is open. */
export type Timers = {
    setInterval(fn: () => void, ms: number): unknown;
    clearInterval(id: unknown): void;
};
const REAL_TIMERS: Timers = {
    setInterval: (fn, ms) => setInterval(fn, ms),
    clearInterval: (id) => clearInterval(id as ReturnType<typeof setInterval>),
};

/** How often the map re-asks pass/check while the inside is open (a revoked pass, a freeze since). */
export const RECHECK_MS = 60_000;
/** The clock's tick while the inside is open: a pass that ends is noticed within this. */
export const TICK_MS = 1_000;
export const SEARCH_MAX_Q = 80;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNat = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const strs = (v: unknown, pick: (x: Record<string, unknown>) => unknown): string[] | null => {
    if (!Array.isArray(v)) return null;
    const out: string[] = [];
    for (const x of v) {
        const s = isObj(x) ? pick(x) : null;
        if (typeof s !== 'string') return null;
        out.push(s);
    }
    return out;
};

/** The info wall (B4 `GET /api/v1/immigration/info`), or null when malformed. */
export function parseCenterInfo(x: unknown): CenterInfo | null {
    if (!isObj(x) || typeof x.grid !== 'string' || !isObj(x.land) || !isNat(x.nous_count)) return null;
    const laws = strs(x.laws, (l) => l.title);
    const zones = strs(x.zones, (z) => z.label);
    const { parcels, built, for_sale } = x.land;
    if (!laws || !zones || !isNat(parcels) || !isNat(built) || !isNat(for_sale)) return null;
    return {
        grid: x.grid,
        polis: typeof x.polis === 'string' ? x.polis : null,
        description: typeof x.description === 'string' ? x.description : null,
        visibility: x.visibility === 'private' ? 'private' : 'public',
        laws,
        zones,
        land: { parcels, built, forSale: for_sale },
        nousCount: x.nous_count,
    };
}

/** The search terminal's answer (B4 `GET /api/v1/immigration/search?q=`), or null when malformed. */
export function parseSearchHits(x: unknown): SearchHits | null {
    if (!isObj(x) || typeof x.q !== 'string') return null;
    const laws = strs(x.laws, (l) => l.title);
    const zones = strs(x.zones, (z) => z.label);
    const nous = strs(x.nous, (n) => n.name);
    return laws && zones && nous ? { q: x.q, laws, zones, nous } : null;
}

export class BorderStore implements BorderSource {
    private snap: BorderSnapshot = { state: INITIAL_BORDER, info: { kind: 'idle' }, search: { kind: 'idle' } };
    private readonly listeners = new Set<() => void>();
    private started = false;
    private clock: unknown = null;
    private lastProbe = 0;
    private searchSeq = 0;

    constructor(
        /** The Grid API origin (api.${DOMAIN}); '' = this page's origin. */
        private readonly gridOrigin: string,
        private readonly fetchFn: typeof fetch = (...a) => fetch(...a),
        private readonly now: () => number = () => Date.now(),
        private readonly timers: Timers = REAL_TIMERS,
    ) {}

    subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener);
        if (!this.started && typeof window !== 'undefined') {
            this.started = true;
            if (this.snap.info.kind !== 'ok') void this.loadInfo();
            this.schedule(this.snap.state); // back on the page: its timers again
            void this.probe();
        }
        return (): void => {
            this.listeners.delete(listener);
            if (this.listeners.size === 0 && this.started) {
                this.started = false; // off the page: no timers left running
                this.stopClock();
            }
        };
    };

    getSnapshot = (): BorderSnapshot => this.snap;

    /** "Show your DID": the signed-in Portal session is the passport (B2). */
    show = (): void => {
        const before = this.snap.state;
        this.apply({ type: 'show' });
        if (this.snap.state === before) return; // already checking, or already inside
        void this.admit();
    };

    /** An inside read (the inside model file, an inside route) was answered 401/403: back to the Center. */
    insideRefused = (): void => {
        this.apply({ type: 'inside_refused' });
    };

    /** The search terminal. An empty or too long query clears it. */
    search = (q: string): void => {
        const query = q.trim();
        const seq = ++this.searchSeq;
        if (!query || query.length > SEARCH_MAX_Q) { this.set({ search: { kind: 'idle' } }); return; }
        this.set({ search: { kind: 'loading' } });
        void (async () => {
            let next: Load<SearchHits> = { kind: 'failed' };
            try {
                const r = await this.fetchFn(`${this.gridOrigin}/api/v1/immigration/search?q=${encodeURIComponent(query)}`, { cache: 'no-store' });
                const hits = r.ok ? parseSearchHits(await r.json()) : null;
                if (hits) next = { kind: 'ok', data: hits };
            } catch { /* the terminal says it cannot be reached */ }
            if (seq === this.searchSeq) this.set({ search: next });
        })();
    };

    private set(next: Partial<BorderSnapshot>): void {
        const s = { ...this.snap, ...next };
        if (s.state === this.snap.state && s.info === this.snap.info && s.search === this.snap.search) return;
        this.snap = s;
        for (const l of this.listeners) l();
    }

    private apply(e: BorderEvent): void {
        const prev = this.snap.state;
        const state = borderStep(prev, e);
        if (state === prev) return;
        this.set({ state });
        this.schedule(state);
    }

    /** The clock runs exactly while the inside is open and the page is there; set again on return. */
    private schedule(s: BorderState): void {
        if (!this.started || !insideOpen(s)) { this.stopClock(); return; }
        if (this.clock !== null) return;
        this.lastProbe = this.now();
        this.clock = this.timers.setInterval(this.onClock, TICK_MS);
    }

    private stopClock(): void {
        if (this.clock !== null) { this.timers.clearInterval(this.clock); this.clock = null; }
    }

    private onClock = (): void => {
        const t = this.now();
        this.apply({ type: 'tick', now: t });
        if (insideOpen(this.snap.state) && t - this.lastProbe >= RECHECK_MS) {
            this.lastProbe = t;
            void this.probe();
        }
    };

    private async probe(): Promise<void> {
        let result: 'pass' | 'none' | 'error' = 'error';
        try {
            const r = await this.fetchFn(`${this.gridOrigin}/api/v1/immigration/pass/check`, { cache: 'no-store', credentials: 'include' });
            result = r.status === 204 ? 'pass' : r.status === 401 ? 'none' : 'error';
        } catch { /* no answer: fail-closed */ }
        this.apply({ type: 'probe', result });
        if (insideOpen(this.snap.state)) this.apply({ type: 'tick', now: this.now() });
    }

    private async admit(): Promise<void> {
        let status = 0;
        let body: unknown = null;
        try {
            const r = await this.fetchFn(`${this.gridOrigin}/api/v1/immigration/admit`, {
                method: 'POST',
                credentials: 'include',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ proof: { kind: 'portal_session' } }),
            });
            status = r.status;
            try { body = await r.json(); } catch { body = null; }
        } catch { /* no answer: an error at the Center */ }
        this.apply({ type: 'admit', status, body, now: this.now() });
    }

    private async loadInfo(): Promise<void> {
        this.set({ info: { kind: 'loading' } });
        try {
            const r = await this.fetchFn(`${this.gridOrigin}/api/v1/immigration/info`, { cache: 'no-store' });
            const info = r.ok ? parseCenterInfo(await r.json()) : null;
            this.set({ info: info ? { kind: 'ok', data: info } : { kind: 'failed' } });
        } catch {
            this.set({ info: { kind: 'failed' } });
        }
    }
}

const stores = new Map<string, BorderStore>();

/** One border per Grid API origin (each Grid answers on its own API). */
export function borderStore(gridOrigin: string): BorderStore {
    let s = stores.get(gridOrigin);
    if (!s) {
        s = new BorderStore(gridOrigin);
        stores.set(gridOrigin, s);
    }
    return s;
}

/** Tests only: forget every border store. */
export function resetBorderStores(): void {
    stores.clear();
}
