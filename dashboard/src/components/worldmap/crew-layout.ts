/**
 * crew-layout — the outside of the Grid as the Grid Builder Crew built it (D-V3-46), laid out for
 * the Bevy view (viz-rs, D-V3-45): spine, hub with its gravity generator, spokes, the twisted wings
 * with one cell per parcel (section × deck), and the exterior city blocks. The geometry is the crew
 * viewer's (`/grids/`, scene.js): a wing point at u ∈ [-1, 1] is at angle θ + u·arc/2 around the
 * spine and at x = xc + u·twist along it, `radial(r, a, x) = (x, r cos a, r sin a)`.
 *
 * The layout is one definition: viz-rs/src/crew_layout.rs is the same code in Rust, and
 * viz-rs/fixtures/crew-parity.json (recorded from this file by test/crew-layout-parity.test.ts)
 * holds them together within 1e-6. Change one → re-record → change the other in the same PR.
 *
 * The plant modules (`model.plant`, crew plan C) are straight boxes beside the spine, one per module,
 * turned by its angle about the spine axis; their rooms are parcels of wing `P` (section = module,
 * deck 1..decks). A plant point at x along the spine, r out from the axis and `across` along the
 * module's width is `plantPoint(a, x, r, across)` (scene.js `moduleBox`, builder plant.ts).
 *
 * Properties P-CREWLAYOUT-01, 02, 04, 05 (verification/PROPERTIES.md); TypeScript = Rust is the parity fixture.
 */

import { layoutDetails, parseDetails, type DetailFile, type DetailLayout } from './crew-detail';

export type V3 = [number, number, number];

export const DEG = Math.PI / 180;
/** Segments along a wing's shell (the crew viewer's NSEG). */
export const SHELL_SEG = 140;
/** Segments along one parcel cell. */
export const CELL_SEG = 6;
export const MAX_WINGS = 100;
export const MAX_PARCELS = 5000;
export const MAX_SPOKES = 1000;
export const MAX_SECTIONS = 50;
export const MAX_BLOCKS = 20000;
export const MAX_PLANT_MODULES = 16;
export const MAX_PLANT_LINKS = 16;
/** The `address.wing` of a plant module's rooms (builder plant.ts PLANT_WING): no wing file has it. */
export const PLANT_WING = 'P';
/** The plant hull outside the decks, each side (builder plant.ts PLANT_HULL). */
export const PLANT_HULL = 2;
/** Every coordinate and length must be within this (metres). */
export const MAX_ABS = 1e6;

const ID = /^[A-Za-z0-9._-]{1,40}$/;
const NAME = /^[A-Za-z0-9 ._-]{1,60}$/;

export const ZONE_COLOR: Record<string, number> = {
    residential: 0x5a84c4,
    business: 0xc2a878,
    shopping: 0x3fa6bd,
    manufacture: 0x9a5a44,
    infrastructure: 0x8a98ac,
};
/** A zone's colour; an unzoned room (null) and any unknown zone are the commons grey. */
export const zoneColor = (zone: string | null): number => (zone !== null && Object.prototype.hasOwnProperty.call(ZONE_COLOR, zone) ? ZONE_COLOR[zone] : 0x8a98ac);

// ── the model, normalised ───────────────────────────────────────────────────

export type CrewWing = {
    id: string; zone: string; theta: number; xc: number; floorRadius: number; arcDeg: number;
    twist: number; width: number; decks: number; deckHeight: number; sections: number;
    /** Length along the wing (m): the detail's u is a fraction of half of it. Default: the floor's arc. */
    length: number;
};
export type CrewSpoke = { id: string; wing: string; from: { x: number; radius: number; angleDeg: number }; to: { x: number; radius: number; angleDeg: number }; width: number; /** Docking collar length at each end (0: none). */ collarLength: number; /** An elevator car runs in it. */ elevator: boolean };
/** `zone` null: a room the Polis has not zoned (crew plan C: wing F's empty shells). */
export type CrewParcel = { id: string; wing: string; section: number; deck: number; zone: string | null; built: boolean };
/** The plant modules (crew `structure/plant.json`): straight boxes `length` along the spine at `xc`, `width` wide, the floor of deck 1 at `floorRadius` from the axis. */
export type CrewPlant = {
    xc: number; floorRadius: number; length: number; width: number; decks: number; deckHeight: number;
    modules: { section: number; angleDeg: number }[];
    /** Each link's x offset from xc: a strut from the spine to the module's inner face. */
    links: number[];
    linkWidth: number;
};
export type CrewBlock = { u: number; across: number; face: 'inner' | 'outer'; L: number; W: number; H: number; lit: number };
export type CrewModel = {
    grid: string;
    rotationMinutes: number;
    sections: { name: string; x0: number; x1: number }[];
    hub: { radius: number; x0: number; x1: number; gravityGeneratorX: number } | null;
    wings: CrewWing[];
    spokes: CrewSpoke[];
    parcels: CrewParcel[];
    exteriors: { wing: string; blocks: CrewBlock[] }[];
    /** The plant modules, or null (none published, or malformed: then only the plant is not drawn). */
    plant: CrewPlant | null;
    /** The structure detail, as the viewer reads it (crew-detail.ts). */
    details: DetailFile[];
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= MAX_ABS;
const pos = (v: unknown): v is number => num(v) && v > 0;
const int = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;

function point(v: unknown): { x: number; radius: number; angleDeg: number } | null {
    if (!isObj(v) || !num(v.x) || !num(v.radius) || v.radius < 0 || !num(v.angleDeg)) return null;
    return { x: v.x, radius: v.radius, angleDeg: v.angleDeg };
}

/**
 * The plant modules, or null when the value is malformed: a module box must clear the spine axis
 * (decks and hull inside the floor radius), module sections are unique, links lie on the module.
 */
export function parsePlant(v: unknown): CrewPlant | null {
    if (!isObj(v) || !num(v.xc) || !pos(v.floorRadius) || !pos(v.length) || !pos(v.width) || !int(v.decks, 1, 10) || !pos(v.deckHeight)) return null;
    if (v.deckHeight * v.decks + PLANT_HULL >= v.floorRadius) return null;
    if (!Array.isArray(v.modules) || v.modules.length < 1 || v.modules.length > MAX_PLANT_MODULES) return null;
    const modules: CrewPlant['modules'] = [];
    const seen = new Set<number>();
    for (const m of v.modules) {
        if (!isObj(m) || !int(m.section, 1, 100000) || seen.has(m.section) || !num(m.angleDeg)) return null;
        seen.add(m.section);
        modules.push({ section: m.section, angleDeg: m.angleDeg });
    }
    const links = v.links === undefined ? [] : v.links;
    if (!Array.isArray(links) || links.length > MAX_PLANT_LINKS) return null;
    for (const l of links) if (!num(l) || Math.abs(l) > v.length / 2) return null;
    const linkWidth = v.linkWidth === undefined ? 0 : v.linkWidth;
    if (!num(linkWidth) || linkWidth < 0 || (links.length > 0 && linkWidth <= 0)) return null;
    return { xc: v.xc, floorRadius: v.floorRadius, length: v.length, width: v.width, decks: v.decks, deckHeight: v.deckHeight, modules, links: [...links], linkWidth };
}

/**
 * The geometry of the crew's published Grid (`/grids/data/<grid>.json`), or null. Null on anything
 * malformed — never a partial station. Only what the outside view draws is kept.
 */
export function parseCrewModel(x: unknown): CrewModel | null {
    if (!isObj(x) || !isObj(x.model)) return null;
    const m = x.model;
    const g = m.grid;
    if (!isObj(g) || typeof g.id !== 'string' || !/^[a-z0-9-]{1,40}$/.test(g.id)) return null;
    const rotationMinutes = g.rotationMinutes === undefined ? 60 : g.rotationMinutes;
    if (!pos(rotationMinutes)) return null;

    const sections: CrewModel['sections'] = [];
    if (m.spine !== undefined) {
        if (!isObj(m.spine) || !Array.isArray(m.spine.sections) || m.spine.sections.length > MAX_SECTIONS) return null;
        for (const s of m.spine.sections) {
            if (!isObj(s) || typeof s.name !== 'string' || !NAME.test(s.name) || !num(s.x0) || !num(s.x1) || s.x1 < s.x0) return null;
            sections.push({ name: s.name, x0: s.x0, x1: s.x1 });
        }
    }
    let hub: CrewModel['hub'] = null;
    if (m.hub !== undefined) {
        const h = m.hub;
        if (!isObj(h) || !pos(h.radius) || !num(h.x0) || !num(h.x1) || h.x1 < h.x0 || !num(h.gravityGeneratorX)) return null;
        hub = { radius: h.radius, x0: h.x0, x1: h.x1, gravityGeneratorX: h.gravityGeneratorX };
    }

    if (!Array.isArray(m.wings) || m.wings.length > MAX_WINGS) return null;
    const wings: CrewWing[] = [];
    const wingIds = new Set<string>();
    for (const w of m.wings) {
        if (!isObj(w) || typeof w.id !== 'string' || !ID.test(w.id) || wingIds.has(w.id)) return null;
        if (typeof w.zone !== 'string' || !ID.test(w.zone)) return null;
        const twist = w.twist === undefined ? 0 : w.twist;
        if (!num(w.theta) || !num(w.xc) || !pos(w.floorRadius) || !pos(w.arcDeg) || w.arcDeg > 360 || !num(twist)) return null;
        if (!pos(w.width) || !int(w.decks, 1, 10) || !pos(w.deckHeight) || !int(w.sections, 1, 200)) return null;
        // the decks and their 2 m of hull fit between the spine axis and the floor
        if (w.deckHeight * w.decks + 2 >= w.floorRadius) return null;
        const length = w.length === undefined ? w.floorRadius * w.arcDeg * DEG : w.length;
        if (!pos(length)) return null;
        wingIds.add(w.id);
        wings.push({ id: w.id, zone: w.zone, theta: w.theta, xc: w.xc, floorRadius: w.floorRadius, arcDeg: w.arcDeg, twist, width: w.width, decks: w.decks, deckHeight: w.deckHeight, sections: w.sections, length });
    }

    const spokes: CrewSpoke[] = [];
    if (m.spokes !== undefined) {
        if (!Array.isArray(m.spokes) || m.spokes.length > MAX_SPOKES) return null;
        for (const s of m.spokes) {
            if (!isObj(s) || typeof s.id !== 'string' || !ID.test(s.id) || typeof s.wing !== 'string' || !ID.test(s.wing) || !pos(s.width)) return null;
            const from = point(s.from), to = point(s.to);
            const collarLength = s.collarLength === undefined ? 0 : s.collarLength;
            if (!from || !to || !num(collarLength) || collarLength < 0) return null;
            spokes.push({ id: s.id, wing: s.wing, from, to, width: s.width, collarLength, elevator: s.elevator === true });
        }
    }

    if (!Array.isArray(m.parcels) || m.parcels.length > MAX_PARCELS) return null;
    const interiors = new Set<string>();
    if (m.interiors !== undefined) {
        if (!Array.isArray(m.interiors) || m.interiors.length > MAX_PARCELS) return null;
        for (const i of m.interiors) {
            if (!isObj(i) || typeof i.parcel !== 'string') return null;
            interiors.add(i.parcel);
        }
    }
    const parcels: CrewParcel[] = [];
    const seen = new Set<string>();
    for (const p of m.parcels) {
        if (!isObj(p) || typeof p.id !== 'string' || !ID.test(p.id) || seen.has(p.id)) return null;
        const a = p.address;
        if (!isObj(a) || typeof a.wing !== 'string' || !ID.test(a.wing) || !int(a.section, 0, 100000) || !int(a.deck, 0, 100000)) return null;
        if (p.zone !== null && (typeof p.zone !== 'string' || !ID.test(p.zone))) return null;
        seen.add(p.id);
        parcels.push({ id: p.id, wing: a.wing, section: a.section, deck: a.deck, zone: p.zone, built: interiors.has(p.id) || p.state === 'starter_built' });
    }

    const exteriors: CrewModel['exteriors'] = [];
    let blocks = 0;
    if (m.exteriors !== undefined) {
        if (!Array.isArray(m.exteriors) || m.exteriors.length > MAX_WINGS) return null;
        for (const e of m.exteriors) {
            if (!isObj(e) || typeof e.wing !== 'string' || !ID.test(e.wing) || !Array.isArray(e.blocks)) return null;
            blocks += e.blocks.length;
            if (blocks > MAX_BLOCKS) return null;
            const bs: CrewBlock[] = [];
            for (const b of e.blocks) {
                if (!isObj(b) || !num(b.u) || !num(b.across) || (b.face !== 'inner' && b.face !== 'outer')) return null;
                if (!pos(b.L) || !pos(b.W) || !pos(b.H)) return null;
                const lit = b.lit === undefined ? 0 : b.lit;
                if (!num(lit)) return null;
                bs.push({ u: b.u, across: b.across, face: b.face, L: b.L, W: b.W, H: b.H, lit });
            }
            exteriors.push({ wing: e.wing, blocks: bs });
        }
    }
    const details = parseDetails(m.details);
    if (!details) return null;
    const plant = m.plant === undefined ? null : parsePlant(m.plant);
    return { grid: g.id, rotationMinutes, sections, hub, wings, spokes, parcels, exteriors, plant, details };
}

// ── the layout ──────────────────────────────────────────────────────────────

export type WingLayout = {
    id: string; zone: string; color: number;
    th: number; span: number; x: number; R: number; W: number; tw: number;
    deck: number; decks: number; n: number; rIn: number; rOut: number;
    /** SHELL_SEG + 1 rings of 4 corners: inner −x, inner +x, outer +x, outer −x. */
    shell: [V3, V3, V3, V3][];
};
export type ParcelCell = {
    id: string; wing: string; section: number; deck: number; zone: string | null; color: number; built: boolean;
    /** null: a wing room. A number: a plant room, in `plant.modules[module]`. */
    module: number | null;
    /**
     * A wing room in the wing's own coordinates: u along the wing, r from the spine axis; across it spans
     * the wing's width. A plant room: u0/u1 are its x along the spine, r out from the axis along the
     * module's normal; across it spans the module's width.
     */
    u0: number; u1: number; rLo: number; rHi: number;
    center: V3;
    /** (u0|u1) × (rLo|rHi) × (−W/2|+W/2), in that bit order. */
    corners: V3[];
};
/** One plant module: a box beside the spine, turned by `angle` (rad) about it. */
export type PlantModuleLayout = {
    section: number; angle: number;
    center: V3;
    /** Columns: along the spine (+x), out from the axis, across (the module's width). */
    basis: [V3, V3, V3];
    /** Length, thickness (rOut − rIn), width. */
    size: V3;
};
export type PlantLayout = {
    xc: number; x0: number; x1: number; rIn: number; rOut: number; halfWidth: number;
    floorRadius: number; deckHeight: number; decks: number;
    modules: PlantModuleLayout[];
    /** The x of each stiffening band around every module (scene.js: max(2, round(length / 18)) + 1 bands). */
    bands: number[];
    links: { section: number; p0: V3; p1: V3; width: number }[];
};
export type BlockLayout = {
    wing: string;
    pos: V3;
    /** Columns of the block's rotation: along the wing, out of the face, across. */
    basis: [V3, V3, V3];
    /** Length (along the wing), height (out of the face), width (across). */
    size: V3;
    shade: V3;
    lit: number;
};
export type CrewLayout = {
    grid: string;
    rotationMinutes: number;
    /** Ornament scale: the Genesis hub is 19 m. */
    rs: number;
    x0: number; x1: number; xm: number; ext: number;
    spine: { x0: number; x1: number; r: number };
    sections: { name: string; x0: number; x1: number }[];
    hub: { x0: number; x1: number; r: number; genX: number; genR: number };
    wings: WingLayout[];
    spokes: { id: string; wing: string; p0: V3; p1: V3; width: number; collar: number; elevator: boolean; /** Its place in the model's list (the viewer's car phase). */ index: number }[];
    parcels: ParcelCell[];
    blocks: BlockLayout[];
    plant: PlantLayout | null;
    details: DetailLayout;
};

export const radial = (r: number, a: number, x: number): V3 => [x, r * Math.cos(a), r * Math.sin(a)];
const norm = (v: V3): V3 => { const l = Math.hypot(v[0], v[1], v[2]); return l > 0 ? [v[0] / l, v[1] / l, v[2] / l] : [0, 0, 0]; };
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** The crew viewer's hash (scene.js), for the blocks' shades. */
export function hash(x: number, y: number, z: number, s: number): number {
    let n = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1274126177) ^ Math.imul(s, 1442695041);
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

type W = WingLayout;
export const wAng = (a: W, u: number): number => a.th + (u * a.span) / 2;
export const wX = (a: W, u: number): number => a.x + u * a.tw;
/** A point of wing `a`: at u along it, radius r from the spine axis, `across` metres off its middle line. */
export const wingPoint = (a: W, u: number, r: number, across: number): V3 => radial(r, wAng(a, u), wX(a, u) + across);
const wTan = (a: W, u: number, r: number): V3 => {
    const ang = wAng(a, u);
    return norm([a.tw, (-r * Math.sin(ang) * a.span) / 2, (r * Math.cos(ang) * a.span) / 2]);
};

function wingOf(w: CrewWing): W {
    const decks = Math.max(1, Math.min(10, w.decks));
    const a: W = {
        id: w.id, zone: w.zone, color: zoneColor(w.zone),
        th: w.theta * DEG, span: w.arcDeg * DEG, x: w.xc, R: w.floorRadius, W: w.width, tw: w.twist,
        deck: w.deckHeight, decks, n: Math.max(1, Math.min(200, w.sections)),
        rIn: w.floorRadius - w.deckHeight * decks - 2, rOut: w.floorRadius + 2, shell: [],
    };
    for (let i = 0; i <= SHELL_SEG; i++) {
        const u = -1 + (2 * i) / SHELL_SEG;
        a.shell.push([wingPoint(a, u, a.rIn, -a.W / 2), wingPoint(a, u, a.rIn, a.W / 2), wingPoint(a, u, a.rOut, a.W / 2), wingPoint(a, u, a.rOut, -a.W / 2)]);
    }
    return a;
}

/** Section s (1-based) of n spans u ∈ [−1 + 2(s−1)/n, −1 + 2s/n]; deck d spans r ∈ [R − d·h, R − (d−1)·h]. */
export function cellBounds(a: { R: number; deck: number; n: number }, section: number, deck: number): { u0: number; u1: number; rLo: number; rHi: number } {
    return { u0: -1 + (2 * (section - 1)) / a.n, u1: -1 + (2 * section) / a.n, rLo: a.R - deck * a.deck, rHi: a.R - (deck - 1) * a.deck };
}

/** A point of plant module angle `a`: x along the spine, r out from the axis along the module's normal, `across` along its width. */
export const plantPoint = (a: number, x: number, r: number, across: number): V3 => [x, r * Math.cos(a) - across * Math.sin(a), r * Math.sin(a) + across * Math.cos(a)];

/** P-CREWLAYOUT-05: the plant modules' boxes, bands and links. `spineR`: the spine's radius (the links' foot). */
export function plantLayout(p: CrewPlant, spineR: number): PlantLayout {
    const x0 = p.xc - p.length / 2, x1 = p.xc + p.length / 2;
    const rIn = p.floorRadius - p.decks * p.deckHeight - PLANT_HULL, rOut = p.floorRadius + PLANT_HULL;
    const nb = Math.max(2, Math.round(p.length / 18));
    const bands: number[] = [];
    for (let i = 0; i <= nb; i++) bands.push(x0 + 0.6 + ((p.length - 1.2) * i) / nb);
    const modules: PlantModuleLayout[] = [];
    const links: PlantLayout['links'] = [];
    for (const m of p.modules) {
        const a = m.angleDeg * DEG;
        modules.push({
            section: m.section, angle: a, center: plantPoint(a, p.xc, (rIn + rOut) / 2, 0),
            basis: [[1, 0, 0], [0, Math.cos(a), Math.sin(a)], [0, -Math.sin(a), Math.cos(a)]], size: [p.length, rOut - rIn, p.width],
        });
        for (const l of p.links) links.push({ section: m.section, p0: radial(spineR, a, p.xc + l), p1: radial(rIn, a, p.xc + l), width: p.linkWidth });
    }
    return { xc: p.xc, x0, x1, rIn, rOut, halfWidth: p.width / 2, floorRadius: p.floorRadius, deckHeight: p.deckHeight, decks: p.decks, modules, bands, links };
}

const minOf = (xs: number[], d: number): number => (xs.length ? Math.min(...xs) : d);
const maxOf = (xs: number[], d: number): number => (xs.length ? Math.max(...xs) : d);

/** P-CREWLAYOUT-01/02: the outside of the station, from the crew's model. Pure. */
export function layoutCrew(m: CrewModel): CrewLayout {
    const wings = m.wings.map(wingOf);
    const byId = new Map(wings.map((a) => [a.id, a]));
    const rmax = maxOf(wings.map((a) => a.rOut), 60);
    const h = m.hub ?? {
        radius: minOf(m.spokes.map((s) => s.from.radius), Math.max(4, rmax * 0.085)),
        x0: minOf(wings.map((a) => a.x - a.W / 2), -10),
        x1: maxOf(wings.map((a) => a.x + a.W / 2), 10),
        gravityGeneratorX: 0,
    };
    const hubR = Math.max(h.radius, 0.5);
    const xs = [h.x0, h.x1, ...m.sections.flatMap((s) => [s.x0, s.x1]), ...wings.flatMap((a) => [a.x - Math.abs(a.tw) - a.W / 2, a.x + Math.abs(a.tw) + a.W / 2])];
    const x0 = Math.min(...xs), x1 = Math.max(...xs);
    const rs = hubR / 19;
    const spineR = Math.max(1.5, hubR * 0.34);
    const plant = m.plant ? plantLayout(m.plant, spineR) : null;

    const parcels: ParcelCell[] = [];
    const taken = new Set<string>();
    for (const p of m.parcels) {
        const a = byId.get(p.wing);
        if (!a && plant && p.wing === PLANT_WING) {
            const k = plant.modules.findIndex((q) => q.section === p.section);
            if (k < 0 || p.deck < 1 || p.deck > plant.decks) continue; // no such module or deck: not drawn
            const at = `${PLANT_WING}|${p.section}|${p.deck}`;
            if (taken.has(at)) continue;
            taken.add(at);
            const ang = plant.modules[k].angle;
            const rLo = plant.floorRadius - p.deck * plant.deckHeight, rHi = plant.floorRadius - (p.deck - 1) * plant.deckHeight, hw = plant.halfWidth;
            const corners: V3[] = [];
            for (let q = 0; q < 8; q++) corners.push(plantPoint(ang, q & 1 ? plant.x1 : plant.x0, q & 2 ? rHi : rLo, q & 4 ? hw : -hw));
            parcels.push({
                id: p.id, wing: PLANT_WING, section: p.section, deck: p.deck, zone: p.zone, color: zoneColor(p.zone), built: p.built, module: k,
                u0: plant.x0, u1: plant.x1, rLo, rHi, center: plantPoint(ang, plant.xc, (rLo + rHi) / 2, 0), corners,
            });
            continue;
        }
        if (!a || p.section < 1 || p.section > a.n || p.deck < 1 || p.deck > a.decks) continue; // no place in its wing: not drawn
        const at = `${a.id}|${p.section}|${p.deck}`;
        if (taken.has(at)) continue; // a second parcel at one address: only the first is drawn
        taken.add(at);
        const b = cellBounds(a, p.section, p.deck);
        const corners: V3[] = [];
        for (let k = 0; k < 8; k++) corners.push(wingPoint(a, k & 1 ? b.u1 : b.u0, k & 2 ? b.rHi : b.rLo, k & 4 ? a.W / 2 : -a.W / 2));
        parcels.push({
            id: p.id, wing: a.id, section: p.section, deck: p.deck, zone: p.zone, color: zoneColor(p.zone), built: p.built, module: null,
            ...b, center: wingPoint(a, (b.u0 + b.u1) / 2, (b.rLo + b.rHi) / 2, 0), corners,
        });
    }

    const spokes: CrewLayout['spokes'] = [];
    for (const [index, s] of m.spokes.entries()) {
        const p0 = radial(s.from.radius, s.from.angleDeg * DEG, s.from.x), p1 = radial(s.to.radius, s.to.angleDeg * DEG, s.to.x);
        if (Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]) < 1) continue;
        spokes.push({ id: s.id, wing: s.wing, p0, p1, width: s.width, collar: s.collarLength, elevator: s.elevator, index });
    }

    const blocks: BlockLayout[] = [];
    let i = 0;
    for (const e of m.exteriors) {
        const a = byId.get(e.wing);
        if (!a) continue;
        const code = a.id.charCodeAt(0);
        for (const b of e.blocks) {
            const face = b.face === 'inner' ? -1 : 1, u = Math.max(-1, Math.min(1, b.u)), ang = wAng(a, u);
            const t = wTan(a, u, a.R), n: V3 = [0, face * Math.cos(ang), face * Math.sin(ang)], c = norm(cross(t, n));
            const base = face < 0 ? a.rIn : a.rOut;
            const hh = (k: number): number => hash(i, code, 5, k);
            const g = 0.2 + 0.32 * hh(36), bronze = hh(37) < 0.3;
            blocks.push({
                wing: a.id, pos: radial(base + (face * b.H) / 2, ang, wX(a, u) + b.across), basis: [t, n, c], size: [b.L, b.H, b.W],
                shade: bronze ? [g * 1.3, g * 1.05, g * 0.62] : [g, g, g * 1.06], lit: Math.max(0, Math.min(1, b.lit)),
            });
            i++;
        }
    }

    const out: CrewLayout = {
        grid: m.grid, rotationMinutes: m.rotationMinutes, rs, x0, x1, xm: (x0 + x1) / 2, ext: Math.max(rmax, (x1 - x0) / 2, 40),
        spine: { x0, x1, r: spineR },
        sections: m.sections.map((s) => ({ ...s })),
        hub: { x0: h.x0, x1: h.x1, r: hubR, genX: h.gravityGeneratorX, genR: hubR * 1.42 },
        wings, spokes, parcels, blocks, plant, details: { instances: [], built: 0, skipped: 0, frames: [] },
    };
    out.details = layoutDetails(out, m.details, new Map(m.wings.map((w) => [w.id, w.length])));
    return out;
}

/**
 * The wing coordinates (u, r, across) of a point, if it is in wing `a`'s span; for checks. Inverts
 * wingPoint: r and the angle come from (y, z); u from the angle; across from x.
 */
export function wingCoords(a: W, p: V3): { u: number; r: number; across: number } {
    const r = Math.hypot(p[1], p[2]);
    let d = Math.atan2(p[2], p[1]) - a.th;
    d = Math.atan2(Math.sin(d), Math.cos(d)); // (−π, π]
    const u = (2 * d) / a.span;
    return { u, r, across: p[0] - wX(a, u) };
}
