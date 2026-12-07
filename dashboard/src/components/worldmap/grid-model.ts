/**
 * The Grid Station View draws the Grid as the Grid Builder Crew built it (D-V3-46, supersedes the
 * ring layout of D-V3-44): spine, hub, spokes, wings, parcels and interiors, published by the crew at
 * `/grids/data/<grid>.json`. The 3D view is the crew's own viewer (`/grids/?embed=1`) in an iframe,
 * so there is one drawing of the Grid, not two. This module is the pure part: checking the published
 * data, summing it per wing, and the map's state, which changes only on a message from that viewer.
 *
 * Properties P-GRIDMAP-01…04 (verification/PROPERTIES.md).
 */

export const GRID_ID = /^[a-z0-9-]{1,40}$/;
/** Parcel ids as the crew writes them (e.g. A-01-d1). */
export const PARCEL_ID = /^[A-Za-z0-9._-]{1,40}$/;
export const MAX_PARCELS = 5000;

export type GridParcel = {
    id: string;
    address: { wing: string; section: number; deck: number };
    /** null: a room with no zone, not land until the Polis zones it (crew plan C, D-V3-40). */
    zone: string | null;
    offer?: 'ready_built' | 'build_yourself';
};
export type GridWing = { id: string; zone: string };
export type GridInterior = { parcel: string; items: unknown[] };
export type GridData = {
    grid: string;
    commit: string;
    publishedAt: string;
    model: { wings: GridWing[]; parcels: GridParcel[]; interiors: GridInterior[] };
    checker: { total: number; failed: number };
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNat = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;

/**
 * P-GRIDMAP-04: the published data, or null. Null on anything malformed — never a partial Grid. Only the
 * fields the map reads are checked and kept; the viewer reads the full model itself.
 */
export function parseGridData(x: unknown): GridData | null {
    if (!isObj(x) || x.version !== 1) return null;
    if (typeof x.grid !== 'string' || !GRID_ID.test(x.grid)) return null;
    if (typeof x.commit !== 'string' || !/^[0-9a-f]{40}$/.test(x.commit)) return null;
    if (typeof x.publishedAt !== 'string' || Number.isNaN(Date.parse(x.publishedAt))) return null;
    const m = x.model, c = x.checker;
    if (!isObj(m) || !isObj(c) || !isNat(c.total) || !isNat(c.failed) || c.failed > c.total) return null;
    if (!Array.isArray(m.wings) || !Array.isArray(m.parcels) || !Array.isArray(m.interiors)) return null;
    if (m.parcels.length > MAX_PARCELS || m.interiors.length > MAX_PARCELS || m.wings.length > 100) return null;
    const wings: GridWing[] = [];
    for (const w of m.wings) {
        if (!isObj(w) || typeof w.id !== 'string' || !PARCEL_ID.test(w.id) || typeof w.zone !== 'string' || !w.zone) return null;
        wings.push({ id: w.id, zone: w.zone });
    }
    const parcels: GridParcel[] = [];
    const seen = new Set<string>();
    for (const p of m.parcels) {
        if (!isObj(p) || typeof p.id !== 'string' || !PARCEL_ID.test(p.id) || seen.has(p.id)) return null;
        const a = p.address;
        if (!isObj(a) || typeof a.wing !== 'string' || !isNat(a.section) || !isNat(a.deck)) return null;
        // zone null: an unzoned room (no zone, no offer) — kept, never a reason to refuse the Grid
        if (p.zone !== null && (typeof p.zone !== 'string' || !p.zone)) return null;
        if (p.offer !== undefined && p.offer !== null && p.offer !== 'ready_built' && p.offer !== 'build_yourself') return null;
        seen.add(p.id);
        parcels.push({ id: p.id, address: { wing: a.wing, section: a.section, deck: a.deck }, zone: p.zone, ...(p.offer ? { offer: p.offer } : {}) });
    }
    const interiors: GridInterior[] = [];
    for (const i of m.interiors) {
        if (!isObj(i) || typeof i.parcel !== 'string' || !Array.isArray(i.items)) return null;
        interiors.push({ parcel: i.parcel, items: i.items });
    }
    return { grid: x.grid, commit: x.commit, publishedAt: x.publishedAt, model: { wings, parcels, interiors }, checker: { total: c.total, failed: c.failed } };
}

/**
 * D-V3-48: the crew's inside file (`/grids/data/<grid>.inside.json`, served only past the border) — the
 * interiors left out of the open file. Its interiors, or null when it is malformed or not the same build
 * as the open file (same version, grid and commit): never a half-matched Grid.
 */
export function parseInsideData(x: unknown, open: Pick<GridData, 'grid' | 'commit'>): GridInterior[] | null {
    if (!isObj(x) || x.version !== 1 || x.grid !== open.grid || x.commit !== open.commit) return null;
    const m = x.model;
    if (!isObj(m) || !Array.isArray(m.interiors) || m.interiors.length > MAX_PARCELS) return null;
    const out: GridInterior[] = [];
    for (const i of m.interiors) {
        if (!isObj(i) || typeof i.parcel !== 'string' || !PARCEL_ID.test(i.parcel) || !Array.isArray(i.items)) return null;
        out.push({ parcel: i.parcel, items: i.items });
    }
    return out;
}

/** The open file's data with the inside file's interiors added (each room once; the open file's copy wins). */
export function joinInside(open: GridData, inside: readonly GridInterior[]): GridData {
    const have = new Set(open.model.interiors.map((i) => i.parcel));
    const extra: GridInterior[] = [];
    for (const i of inside) {
        if (have.has(i.parcel)) continue;
        have.add(i.parcel);
        extra.push(i);
    }
    return extra.length === 0 ? open : { ...open, model: { ...open.model, interiors: [...open.model.interiors, ...extra] } };
}

export type WingSummary ={ id: string; zone: string; parcels: number; built: number; readyBuilt: number; buildYourself: number };

/**
 * P-GRIDMAP-03: one row per wing; each parcel counted once, in its own wing; built ⊆ parcels.
 * P-GRIDMAP-07: a home sold empty (build_yourself) is never counted as built, even when the crew
 * gave it a reception room: the rest of it is still for its owner to build.
 */
export function wingSummary(d: GridData['model']): WingSummary[] {
    const built = new Set(d.interiors.map(i => i.parcel));
    return d.wings.map(w => {
        const ps = d.parcels.filter(p => p.address.wing === w.id);
        return {
            id: w.id,
            zone: w.zone,
            parcels: ps.length,
            built: ps.filter(p => p.offer !== 'build_yourself' && built.has(p.id)).length,
            readyBuilt: ps.filter(p => p.offer === 'ready_built').length,
            buildYourself: ps.filter(p => p.offer === 'build_yourself').length,
        };
    });
}

// ---- the bridge to the embedded viewer ----

export type ViewerMsg =
    | { type: 'ready'; grid: string; commit: string; parcels: string[] }
    | { type: 'state'; grid: string; commit: string; inside: string | null }
    | { type: 'error'; error: string };

/** A message from the viewer, or null. The viewer marks its messages `source: 'noesis-grid-viewer'`. */
export function parseViewerMessage(data: unknown): ViewerMsg | null {
    if (!isObj(data) || data.source !== 'noesis-grid-viewer') return null;
    const g = data.grid, c = data.commit;
    const okGrid = typeof g === 'string' && GRID_ID.test(g) && typeof c === 'string' && /^[0-9a-f]{40}$/.test(c);
    if (data.type === 'ready') {
        if (!okGrid || !Array.isArray(data.parcels) || data.parcels.length > MAX_PARCELS) return null;
        if (!data.parcels.every(p => typeof p === 'string' && PARCEL_ID.test(p))) return null;
        return { type: 'ready', grid: g as string, commit: c as string, parcels: [...new Set(data.parcels as string[])] };
    }
    if (data.type === 'state') {
        const i = data.inside;
        if (!okGrid || !(i === null || (typeof i === 'string' && PARCEL_ID.test(i)))) return null;
        return { type: 'state', grid: g as string, commit: c as string, inside: i as string | null };
    }
    if (data.type === 'error') return typeof data.error === 'string' ? { type: 'error', error: data.error.slice(0, 200) } : null;
    return null;
}

/** What the map knows about the view: the Grid shown, the parcels it can enter, the one it is in. */
export type MapState = { grid: string | null; commit: string | null; parcels: string[]; inside: string | null; error: string | null };
export const INITIAL_MAP_STATE: MapState = { grid: null, commit: null, parcels: [], inside: null, error: null };

/** A browser message event, reduced to what the check needs. */
export type MapEvent = { origin: string; fromViewer: boolean; data: unknown };

/**
 * P-GRIDMAP-01/02: the next map state. A message changes the state only if it comes from the embedded
 * viewer's own window, on this page's origin, and is a well-formed viewer message. `inside` is always
 * null or one of the parcels the viewer listed in its last `ready` for the same Grid.
 */
export function applyViewerEvent(s: MapState, e: MapEvent, ownOrigin: string): MapState {
    if (e.origin !== ownOrigin || !e.fromViewer) return s;
    const m = parseViewerMessage(e.data);
    if (!m) return s;
    if (m.type === 'ready') return { grid: m.grid, commit: m.commit, parcels: m.parcels, inside: null, error: null };
    if (m.type === 'state') {
        if (m.grid !== s.grid) return s; // a state before (or not matching) the ready is ignored
        if (m.inside !== null && !s.parcels.includes(m.inside)) return s;
        return { ...s, commit: m.commit, inside: m.inside };
    }
    return { ...s, error: m.error };
}

/** The message that asks the viewer to open a parcel (or the overview when null). */
export function enterMessage(parcel: string | null): { source: 'noesis-grid-map'; type: 'enter'; parcel: string } | { source: 'noesis-grid-map'; type: 'overview' } {
    return parcel === null ? { source: 'noesis-grid-map', type: 'overview' } : { source: 'noesis-grid-map', type: 'enter', parcel };
}

/**
 * The message that stops (true) or restarts (false) the viewer's own render loop: sent while Bevy
 * draws the outside, so only one renderer draws (P-CREWVIEW-01). A viewer that predates it ignores it.
 */
export function pauseMessage(paused: boolean): { source: 'noesis-grid-map'; type: 'pause'; paused: boolean } {
    return { source: 'noesis-grid-map', type: 'pause', paused };
}

// ---- the Grid's parcel registry, per room (D-V3-46: each Genesis parcel is one crew-built room) ----

/** What the registry says about one room: for sale at a price, owned, or civic land. */
export type RoomSale = { kind: 'for_sale'; priceWei: number } | { kind: 'owned' } | { kind: 'civic' };

/**
 * P-GRIDMAP-05: the registry feed (`GET /api/v1/civic/parcels`) as room → sale status, or null when the
 * feed is malformed (refused whole: never a half-right price list). A room is "for sale" only when the
 * feed lists its parcel available, on land that is not civic, at a positive whole price.
 */
export function parseRoomSales(x: unknown): Map<string, RoomSale> | null {
    if (!isObj(x) || !Array.isArray(x.parcels) || x.parcels.length > MAX_PARCELS) return null;
    const out = new Map<string, RoomSale>();
    for (const p of x.parcels) {
        if (!isObj(p)) return null;
        const c = p.crew_parcel;
        if (c === null || c === undefined) continue; // land with no crew-built room yet
        if (typeof c !== 'string' || !PARCEL_ID.test(c) || out.has(c)) return null;
        if (p.status !== 'available' && p.status !== 'owned') return null;
        if (!isNat(p.price_wei)) return null;
        const civic = p.zone_kind === 'civic';
        out.set(c, p.status === 'owned' ? { kind: 'owned' } : civic || p.price_wei === 0 ? { kind: 'civic' } : { kind: 'for_sale', priceWei: p.price_wei });
    }
    return out;
}

/**
 * P-GRIDMAP-06: the registry feed as room → how many are inside it now (`occupant_count`), or null when the
 * feed is malformed (refused whole). Only rooms the feed names, each once, with a whole count ≥ 0.
 */
export function parseRoomOccupants(x: unknown): Map<string, number> | null {
    if (!isObj(x) || !Array.isArray(x.parcels) || x.parcels.length > MAX_PARCELS) return null;
    const out = new Map<string, number>();
    for (const p of x.parcels) {
        if (!isObj(p)) return null;
        const c = p.crew_parcel;
        if (c === null || c === undefined) continue;
        if (typeof c !== 'string' || !PARCEL_ID.test(c) || out.has(c)) return null;
        if (!isNat(p.occupant_count)) return null;
        out.set(c, p.occupant_count);
    }
    return out;
}

/** Short text for how many are inside a room ('' when nobody is). */
export function occupantText(n: number | undefined): string {
    return n ? `${n} inside` : '';
}

/** Short text for a room's sale status. */
export function saleText(s: RoomSale | undefined): string {
    if (!s) return '';
    return s.kind === 'for_sale' ? `for sale · ${s.priceWei}` : s.kind === 'owned' ? 'owned' : 'civic';
}
