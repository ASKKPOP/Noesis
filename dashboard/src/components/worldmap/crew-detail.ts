/**
 * crew-detail — the structure detail of the crew-built Grid (`model.details`, the crew's
 * detail/<area>.json: ribs, plating, window rows, antennas, dishes, radiators, docking ports,
 * thrusters, trusses, beacons, conduits, hatches, vent grilles, edge lights, status lights, gyro
 * housings, address plates, hull cameras, grapple fixtures, robot rails, star trackers, laser
 * links, power couplings, manipulator arms, propellant tanks, coolant pumps, service bays, bay
 * galleries: all 28 kinds the crew publishes, P-CREWDETAIL-02), placed for the Bevy outside view exactly as the
 * crew's three.js viewer places it (scene.js "structure detail"): every part is built in its own
 * surface frame — e1 along (the wing / the spine axis), e2 across, e3 out of the hull, origin on the
 * hull — from a few shared primitives; each (primitive, finish) is one instanced draw.
 *
 * The layout is one definition: viz-rs/src/crew_detail.rs is the same code in Rust, held together by
 * the parity fixture (viz-rs/fixtures/crew-parity.json, test/crew-layout-parity.test.ts).
 * A plant module's parts (area `plant:<n>`, n = the module's section) are placed like a wing face's on
 * a straight box: u along the module, `across` along its width, faces inner / outer / side.
 * Properties P-CREWDETAIL-01, P-CREWDETAIL-02, P-DETAIL-BAY-01 (verification/PROPERTIES.md).
 */
import { DEG, plantPoint, radial, type CrewLayout, type PlantLayout, type PlantModuleLayout, type V3, type WingLayout } from './crew-layout';

export const DETAIL_KINDS = [
    'hull_rib', 'plating_band', 'window_row', 'antenna', 'sensor_dish', 'radiator_fin', 'docking_port', 'thruster', 'truss', 'beacon', 'conduit', 'hatch',
    // the crew's hull kinds of 2026-12-07 (builder model/src/detail.ts; operator, 2026-12-07: "Yes, fix it here")
    'vent_grille', 'edge_light', 'status_light', 'gyro_housing', 'address_plate', 'hull_camera', 'grapple_fixture', 'robot_rail',
    // pass 22's hull kinds (builder model/src/detail.ts; operator, 2026-12-07: "Yes, add them")
    'star_tracker', 'laser_link', 'power_coupling',
    // pass 23's hull work kinds (builder PR 138)
    'manipulator_arm', 'propellant_tank', 'coolant_pump',
    // the inward service bays of wings E and F (studio (inner-bays), 2026-12-11; D-V3-60)
    'service_bay', 'bay_gallery',
    // the ring-interior AI city pilot kinds (studio (ring-city), 2026-12-11; D-V3-59, D-V3-61)
    'habitat_block', 'exchange_block', 'city_walk', 'garden_court', 'water_channel',
] as const;
export type DetailKind = (typeof DETAIL_KINDS)[number];
/** At most this many parts of one detail file are read (the crew's MAX_DETAIL_PARTS; the viewer slices too). */
export const MAX_DETAIL_PARTS = 1000;
export const MAX_DETAIL_FILES = 100;

export type DetailPart = {
    kind: DetailKind;
    /** [along, across, out], as the viewer reads them (Number(v) || 0), before clamping. */
    size: V3;
    /** 0..1 (the viewer's default 1). */
    lit: number;
    u: number; across: number; face: 'inner' | 'outer' | 'side' | null; sign: 1 | -1; x: number; angle: number;
    /** What an address plate's marks are made from: the viewer's String(label || parcel || ''). */
    mark: string;
};
export type DetailFile = { area: string; parts: DetailPart[] };

export type Prim = 'box' | 'cyl' | 'tube' | 'cone' | 'sphere' | 'dish' | 'disc';
export type Finish = 'plate' | 'dark' | 'frame' | 'white' | 'foil' | 'nozzle' | 'glow' | 'blink';
/** One drawn piece: its primitive, its finish, its matrix (column-major, unit primitive → station) and its colour (linear RGB). */
export type DetailInstance = { prim: Prim; fin: Finish; m: number[]; color: V3 };

const FINISH_COLOR: Record<Finish, number> = { plate: 0xb0aa9d, dark: 0x54534c, frame: 0x7a776d, white: 0xc9c3b6, foil: 0xffffff, nozzle: 0x3a3f46, glow: 0xffd9a0, blink: 0xff4040 };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
/** The viewer's reading of a number: Number(v) || 0. */
const n0 = (v: unknown): number => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
const isKind = (k: unknown): k is DetailKind => typeof k === 'string' && (DETAIL_KINDS as readonly string[]).includes(k);

/**
 * The detail files as the viewer reads them: at most MAX_DETAIL_PARTS (1000) parts each; a part of an unknown kind or
 * with fewer than three sizes is dropped (the viewer skips it). Null when `details` is not an array
 * of files (then the whole model is refused, P-CREWLAYOUT-04).
 */
export function parseDetails(x: unknown): DetailFile[] | null {
    if (x === undefined) return [];
    if (!Array.isArray(x) || x.length > MAX_DETAIL_FILES) return null;
    const out: DetailFile[] = [];
    for (const d of x) {
        if (!isObj(d) || typeof d.area !== 'string' || d.area.length > 60) return null;
        const raw = Array.isArray(d.parts) ? d.parts.slice(0, MAX_DETAIL_PARTS) : [];
        const parts: DetailPart[] = [];
        for (const p of raw) {
            if (!isObj(p) || !isKind(p.kind) || !Array.isArray(p.size) || p.size.length < 3) continue;
            const face = p.face === 'inner' || p.face === 'outer' || p.face === 'side' ? p.face : null;
            parts.push({
                kind: p.kind, size: [n0(p.size[0]), n0(p.size[1]), n0(p.size[2])],
                lit: Math.max(0, Math.min(1, p.lit == null ? 1 : n0(p.lit))),
                u: n0(p.u), across: n0(p.across), face, sign: Number(p.sign) < 0 ? -1 : 1, x: n0(p.x), angle: n0(p.angle),
                mark: String(p.label || p.parcel || ''),
            });
        }
        out.push({ area: d.area, parts });
    }
    return out;
}

// ── 4×4 and quaternion helpers, as three.js computes them ───────────────────

type M4 = number[]; // column-major
type Q = [number, number, number, number]; // x y z w
const QI: Q = [0, 0, 0, 1];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (v: V3): V3 => { const l = Math.hypot(v[0], v[1], v[2]); return l > 0 ? [v[0] / l, v[1] / l, v[2] / l] : [0, 0, 0]; };
const scale = (v: V3, k: number): V3 => [v[0] * k, v[1] * k, v[2] * k];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];

export function quatAxisAngle(ax: V3, ang: number): Q {
    const s = Math.sin(ang / 2);
    return [ax[0] * s, ax[1] * s, ax[2] * s, Math.cos(ang / 2)];
}
/** three's Quaternion.setFromUnitVectors(from = +Y, to). */
export function quatFromUp(to: V3): Q {
    const r = to[1] + 1;
    const q: Q = r < Number.EPSILON ? [0, 0, 1, 0] : [to[2], 0, -to[0], r]; // (from = +Y: |x| > |z| is false)
    const l = Math.hypot(q[0], q[1], q[2], q[3]);
    return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
}
/** three's Matrix4.compose. */
export function compose(p: V3, q: Q, s: V3): M4 {
    const [x, y, z, w] = q;
    const x2 = x + x, y2 = y + y, z2 = z + z;
    const xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
    return [
        (1 - (yy + zz)) * s[0], (xy + wz) * s[0], (xz - wy) * s[0], 0,
        (xy - wz) * s[1], (1 - (xx + zz)) * s[1], (yz + wx) * s[1], 0,
        (xz + wy) * s[2], (yz - wx) * s[2], (1 - (xx + yy)) * s[2], 0,
        p[0], p[1], p[2], 1,
    ];
}
export function mul(a: M4, b: M4): M4 {
    const o = new Array<number>(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
        let v = 0;
        for (let k = 0; k < 4; k++) v += a[k * 4 + r] * b[c * 4 + k];
        o[c * 4 + r] = v;
    }
    return o;
}
/** A frame: columns e1o, e2, e3 and origin `at` (scene.js `basis`). */
export function basis(e1: V3, e3: V3, at: V3): M4 {
    const e2 = norm(cross(e3, e1)), e1o = norm(cross(e2, e3));
    return [e1o[0], e1o[1], e1o[2], 0, e2[0], e2[1], e2[2], 0, e3[0], e3[1], e3[2], 0, at[0], at[1], at[2], 1];
}
export const srgbToLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
export function hexLinear(hex: number, k = 1): V3 {
    return [srgbToLinear(((hex >> 16) & 255) / 255) * k, srgbToLinear(((hex >> 8) & 255) / 255) * k, srgbToLinear((hex & 255) / 255) * k];
}

const XAX: V3 = [1, 0, 0];
const AX = { out: quatAxisAngle([1, 0, 0], Math.PI / 2), along: quatAxisAngle([0, 0, 1], -Math.PI / 2), across: QI };

// ── the builders, one per kind (scene.js `B`) ───────────────────────────────

/** An address plate's marks: FNV-1a (32 bit) over the mark's UTF-16 units, as the viewer computes it. */
export function addressHash(text: string): number {
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619) >>> 0;
    return h;
}

type Emit = (F: M4, prim: Prim, fin: Finish, at: V3, q: Q | null, s: V3, color?: V3) => void;

function builders(emit: Emit) {
    const box = (F: M4, fin: Finish, at: V3, s: V3, color?: V3): void => emit(F, 'box', fin, at, null, s, color);
    const cyl = (F: M4, prim: Prim, fin: Finish, at: V3, axis: keyof typeof AX, r: number, len: number, color?: V3): void => emit(F, prim, fin, at, AX[axis], [2 * r, len, 2 * r], color);
    const glow = (lit: number, base = FINISH_COLOR.glow): V3 => hexLinear(base, 0.25 + 0.75 * lit);
    return {
        hull_rib(F: M4, p: DetailPart, [a, b, c]: V3): void {
            box(F, 'frame', [0, 0, c / 2], [a, b, c]);
            box(F, 'dark', [0, 0, c + 0.08], [Math.max(a, Math.min(3, p.size[1] || a)), b, 0.16]);
        },
        plating_band(F: M4, _p: DetailPart, [a, b, c]: V3, _lit: number, seg: number): void {
            const n = Math.max(1, Math.round(a / 4)), w = a / n;
            for (let i = 0; i < n; i++) box(F, (i + (seg || 0)) % 2 ? 'plate' : 'dark', [-a / 2 + (i + 0.5) * w, 0, c / 2], [w * 0.96, b, c]);
        },
        window_row(F: M4, _p: DetailPart, [a, b, c]: V3, lit: number): void { // drawn as a thermal louvre (D-V3-50: no windows): a dark frame and slats whose cool glow is the heat behind them
            box(F, 'dark', [0, 0, c * 0.3], [a, b * 1.3, c * 0.6]);
            const rows = 4, col = glow(lit, 0x5fd4e6);
            for (let r = 0; r < rows; r++) box(F, 'glow', [0, -b / 2 + ((r + 0.5) * b) / rows, c * 0.65], [a * 0.96, (b / rows) * 0.35, c * 0.1], col);
        },
        antenna(F: M4, _p: DetailPart, [a, b, c]: V3): void {
            const r = Math.max(0.08, Math.min(a, b) / 6);
            cyl(F, 'cyl', 'dark', [0, 0, c * 0.04], 'out', Math.min(a, b) / 2, c * 0.08);
            cyl(F, 'cyl', 'frame', [0, 0, c / 2], 'out', r, c);
            for (const h of [0.55, 0.72, 0.88]) box(F, 'frame', [0, 0, c * h], [Math.max(a, b) * (1.2 - h), r, r]);
            cyl(F, 'sphere', 'blink', [0, 0, c], 'out', r * 1.6, r * 3.2, hexLinear(0xff5040));
        },
        sensor_dish(F: M4, _p: DetailPart, [a, b, c]: V3): void {
            const d = Math.max(a, b), m = c * 0.45;
            cyl(F, 'cyl', 'dark', [0, 0, m / 2], 'out', d * 0.08, m);
            box(F, 'frame', [0, 0, m], [d * 0.5, d * 0.08, d * 0.08]);
            emit(F, 'dish', 'white', [0, 0, m + 0.05], AX.out, [d, c, d]);
            cyl(F, 'cyl', 'frame', [0, 0, m + c * 0.3], 'out', d * 0.015, c * 0.5);
            cyl(F, 'cyl', 'dark', [0, 0, m + c * 0.55], 'out', d * 0.05, d * 0.08);
        },
        radiator_fin(F: M4, _p: DetailPart, [a, b, c]: V3): void { // unfolded thermal radiator wing(s) on a manifold, spaced >= 1.5x blade height (>= 6 m) apart so faces see deep space
            const mh = Math.min(0.5, c * 0.2), h = Math.max(0.1, c - mh);
            const pitch = Math.max(h * 1.5, 6), n = Math.max(1, Math.floor(b / pitch)), g = b / n;
            const mw = Math.min(g, 0.9), pt = Math.min(0.14, g * 0.2), ft = Math.min(0.28, g * 0.35);
            const railH = Math.min(0.24, h * 0.12), ribs = Math.max(1, Math.round(a / 5)), rw = Math.min(0.2, a / (ribs * 4));
            const ribH = h - railH;
            for (let i = 0; i < n; i++) {
                const y = -b / 2 + (i + 0.5) * g;
                box(F, 'dark', [0, y, mh / 2], [a, mw, mh]);
                box(F, 'white', [0, y, mh + h / 2], [a, pt, h]);
                box(F, 'frame', [0, y, mh + h - railH / 2], [a, ft, railH]);
                for (let r = 0; r < ribs; r++) box(F, 'frame', [-a / 2 + ((r + 0.5) * a) / ribs, y, mh + ribH / 2], [rw, ft, ribH]);
            }
        },
        docking_port(F: M4, _p: DetailPart, [a, b, c]: V3, lit: number): void {
            const r = Math.min(a, b) / 2;
            cyl(F, 'tube', 'foil', [0, 0, c / 2], 'out', r, c);
            cyl(F, 'tube', 'dark', [0, 0, c], 'out', r * 1.08, Math.max(0.3, c * 0.12));
            emit(F, 'disc', 'dark', [0, 0, c * 0.85], null, [r * 1.8, r * 1.8, 1]);
            for (const s of [-1, 1]) cyl(F, 'sphere', 'glow', [s * r * 1.15, 0, c], 'out', 0.3, 0.6, glow(lit, 0x6fd8ff));
        },
        thruster(F: M4, _p: DetailPart, [a, b, c]: V3): void {
            box(F, 'dark', [0, 0, c * 0.3], [a * 0.4, b * 0.4, c * 0.6]);
            const n = Math.min(a, b) * 0.2;
            for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                emit(F, 'cone', 'nozzle', [dx * a * 0.35, dy * b * 0.35, c * 0.45], quatFromUp(norm([-dx, -dy, 0])), [n, Math.max(a, b) * 0.3, n]);
            }
        },
        truss(F: M4, _p: DetailPart, [a, b, c]: V3): void {
            const r = Math.max(0.08, Math.min(b, c) / 14), n = Math.max(1, Math.round(a / Math.max(1.5, c))), bay = a / n;
            for (const [y, z] of [[-b / 2, 0.2], [b / 2, 0.2], [0, c]]) cyl(F, 'cyl', 'frame', [0, y, z], 'along', r, a);
            const h = Math.max(0.1, c - 0.2), lace = Math.hypot(b / 2, h);
            for (let i = 0; i <= n; i++) {
                const x = -a / 2 + i * bay;
                box(F, 'frame', [x, 0, 0.2], [r * 2, b, r * 2]);
                for (const s of [-1, 1]) emit(F, 'cyl', 'frame', [x, (s * b) / 4, 0.2 + h / 2], quatFromUp(norm([0, (-s * b) / 2, h])), [r * 2, lace, r * 2]);
            }
        },
        beacon(F: M4, _p: DetailPart, [a, b, c]: V3, lit: number): void {
            cyl(F, 'cyl', 'dark', [0, 0, c * 0.2], 'out', Math.min(a, b) * 0.35, c * 0.4);
            cyl(F, 'sphere', 'blink', [0, 0, c * 0.7], 'out', Math.min(a, b) * 0.35, c * 0.6, hexLinear(0xff4040, 0.3 + 0.7 * lit));
        },
        conduit(F: M4, _p: DetailPart, [a, b, c]: V3): void {
            const r = Math.min(b, c) / 2;
            cyl(F, 'cyl', 'frame', [0, 0, r], 'along', r * 0.8, a);
            const n = Math.max(1, Math.round(a / 3));
            for (let i = 0; i <= n; i++) box(F, 'dark', [-a / 2 + (i * a) / n, 0, r], [Math.min(0.2, a / 4), b, c]);
        },
        hatch(F: M4, _p: DetailPart, [a, b, c]: V3): void {
            for (const s of [-1, 1]) { box(F, 'dark', [s * (a / 2 - 0.08), 0, c / 2], [0.16, b, c]); box(F, 'dark', [0, s * (b / 2 - 0.08), c / 2], [a, 0.16, c]); }
            box(F, 'plate', [0, 0, c * 0.2], [a - 0.32, b - 0.32, c * 0.4]);
            box(F, 'frame', [0, 0, c * 0.45], [a * 0.4, 0.08, 0.1]);
        },
        vent_grille(F: M4, _p: DetailPart, [a, b, c]: V3): void { // a frame round a dark well of round cells, every other row shifted half a cell
            for (const s of [-1, 1]) { box(F, 'frame', [s * (a / 2 - 0.05), 0, c / 2], [0.1, b, c]); box(F, 'frame', [0, s * (b / 2 - 0.05), c / 2], [a, 0.1, c]); }
            box(F, 'nozzle', [0, 0, c * 0.15], [a - 0.2, b - 0.2, c * 0.3]);
            const cell = Math.max(0.2, Math.min(a, b) / 3, Math.max(a, b) / 8), nx = Math.max(1, Math.floor((a - 0.2) / cell)), ny = Math.max(1, Math.floor((b - 0.2) / cell));
            for (let j = 0; j < ny; j++) {
                const odd = j % 2 === 1 && nx > 1;
                for (let i = 0; i < nx - (odd ? 1 : 0); i++) cyl(F, 'tube', 'dark', [(-(nx - 1) * cell) / 2 + (i + (odd ? 0.5 : 0)) * cell, (-(ny - 1) * cell) / 2 + j * cell, c * 0.55], 'out', cell * 0.42, c * 0.5);
            }
        },
        edge_light(F: M4, _p: DetailPart, [a, b, c]: V3, lit: number): void { // a dark rail carrying one strip of cool light
            box(F, 'dark', [0, 0, c * 0.25], [a, b, c * 0.5]);
            box(F, 'glow', [0, 0, c * 0.6], [a * 0.98, b * 0.5, c * 0.2], glow(lit, 0xbfe9f2));
        },
        status_light(F: M4, _p: DetailPart, [a, b, c]: V3, lit: number): void { // a small collar and a dim cyan lamp (no status green)
            cyl(F, 'cyl', 'dark', [0, 0, c * 0.2], 'out', Math.min(a, b) * 0.45, c * 0.4);
            cyl(F, 'sphere', 'glow', [0, 0, c * 0.6], 'out', Math.min(a, b) * 0.3, c * 0.6, hexLinear(0x5fd4e6, (0.25 + 0.75 * lit) * 0.7));
        },
        gyro_housing(F: M4, _p: DetailPart, [a, b, c]: V3): void { // a drum on a base plate, a hoop round its middle and four hold-down blocks
            const r = Math.min(a, b) * 0.4;
            box(F, 'dark', [0, 0, c * 0.1], [a, b, c * 0.2]);
            cyl(F, 'cyl', 'plate', [0, 0, c * 0.6], 'out', r, c * 0.8);
            cyl(F, 'tube', 'frame', [0, 0, c * 0.6], 'out', r * 1.06, c * 0.14);
            for (const sx of [-1, 1]) for (const sy of [-1, 1]) box(F, 'frame', [sx * (a / 2 - a * 0.08), sy * (b / 2 - b * 0.08), c * 0.3], [a * 0.12, b * 0.12, c * 0.2]);
        },
        address_plate(F: M4, p: DetailPart, [a, b, c]: V3): void { // a light plate in a dark rim; a row of machine-read marks made from the label
            box(F, 'dark', [0, 0, c * 0.3], [a, b, c * 0.6]);
            box(F, 'plate', [0, 0, c * 0.65], [a - 0.16, b - 0.16, c * 0.7]);
            const n = Math.max(4, Math.min(16, Math.round((a - 0.4) / 0.3))), w = (a - 0.4) / n, h = addressHash(p.mark);
            for (let i = 0; i < n; i++) {
                const end = i === 0 || i === n - 1;
                if ((h >>> (i % 32)) & 1 || end) box(F, 'nozzle', [-(a - 0.4) / 2 + (i + 0.5) * w, 0, c * 1.01], [w * 0.6, (b - 0.4) * (end ? 1 : 0.6), c * 0.06]);
            }
        },
        hull_camera(F: M4, _p: DetailPart, [a, b, c]: V3): void { // a dark base, a post, a pod housing and a lens barrel looking along the hull
            const lr = Math.min(0.15 * Math.min(a, b), 0.2 * c);
            box(F, 'dark', [0, 0, c * 0.075], [a, b, c * 0.15]);
            cyl(F, 'cyl', 'frame', [0, 0, c * 0.3], 'out', 0.12 * Math.min(a, b), c * 0.3);
            box(F, 'plate', [-a * 0.1, 0, c * 0.7], [a * 0.7, b * 0.6, c * 0.4]);
            cyl(F, 'cyl', 'nozzle', [a * 0.375, 0, c * 0.7], 'along', lr, a * 0.25);
        },
        grapple_fixture(F: M4, _p: DetailPart, [a, b, c]: V3): void { // a base plate, four guide cams round a shaft, and the knob the arm's end closes on
            const s = Math.min(a, b);
            box(F, 'frame', [0, 0, c * 0.1], [a, b, c * 0.2]);
            for (const e of [-1, 1]) { box(F, 'plate', [e * a * 0.3, 0, c * 0.3], [a * 0.12, b * 0.5, c * 0.2]); box(F, 'plate', [0, e * b * 0.3, c * 0.3], [a * 0.5, b * 0.12, c * 0.2]); }
            cyl(F, 'cyl', 'dark', [0, 0, c * 0.55], 'out', s * 0.08, c * 0.7);
            cyl(F, 'cyl', 'dark', [0, 0, c * 0.95], 'out', s * 0.14, c * 0.1);
        },
        robot_rail(F: M4, _p: DetailPart, [a, b, c]: V3): void { // a steel rail on dark standoff clamps every ≈2 m, with dark anchor sockets in its top every ≈3 m
            const n = Math.max(1, Math.round(a / 2)), m = Math.max(1, Math.round(a / 3));
            for (let i = 0; i < n; i++) box(F, 'dark', [-a / 2 + ((i + 0.5) * a) / n, 0, c * 0.125], [Math.min(0.2, a / 4), b, c * 0.25]);
            box(F, 'frame', [0, 0, c * 0.5], [a, b * 0.3, c * 0.5]);
            box(F, 'frame', [0, 0, c * 0.86], [a, b, c * 0.22]);
            for (let i = 0; i < m; i++) box(F, 'nozzle', [-a / 2 + ((i + 0.5) * a) / m, 0, c * 0.97], [Math.min(0.15, a / 4), b * 0.5, c * 0.06]);
        },
        star_tracker(F: M4, _p: DetailPart, [a, b, c]: V3): void { // a dark base, a frame collar, a baffle tube looking out and its lens
            const s = Math.min(a, b);
            box(F, 'dark', [0, 0, c * 0.075], [a, b, c * 0.15]);
            box(F, 'frame', [0, 0, c * 0.25], [a * 0.6, b * 0.6, c * 0.2]);
            cyl(F, 'tube', 'plate', [0, 0, c * 0.675], 'out', s * 0.3, c * 0.65);
            cyl(F, 'cyl', 'nozzle', [0, 0, c * 0.38], 'out', s * 0.22, c * 0.06);
        },
        laser_link(F: M4, _p: DetailPart, [a, b, c]: V3): void { // a dark base, a pedestal, two yoke arms and the terminal barrel with its aperture
            const s = Math.min(a, b), r = Math.min(b * 0.28, c * 0.3);
            box(F, 'dark', [0, 0, c * 0.05], [a, b, c * 0.1]);
            cyl(F, 'cyl', 'frame', [0, 0, c * 0.2], 'out', s * 0.2, c * 0.2);
            for (const e of [-1, 1]) box(F, 'frame', [0, e * b * 0.35, c * 0.5], [a * 0.2, b * 0.1, c * 0.4]);
            cyl(F, 'cyl', 'plate', [-a * 0.02, 0, c * 0.7], 'along', r, a * 0.96);
            cyl(F, 'cyl', 'nozzle', [a * 0.48, 0, c * 0.7], 'along', r * 0.8, a * 0.04);
        },
        power_coupling(F: M4, _p: DetailPart, [a, b, c]: V3): void { // a dark base, a plated housing, the socket on top and two guide pins
            const s = Math.min(a, b);
            box(F, 'dark', [0, 0, c * 0.1], [a, b, c * 0.2]);
            box(F, 'plate', [0, 0, c * 0.45], [a * 0.8, b * 0.8, c * 0.5]);
            cyl(F, 'cyl', 'nozzle', [0, 0, c * 0.8], 'out', s * 0.28, c * 0.2);
            for (const e of [-1, 1]) cyl(F, 'cyl', 'frame', [e * a * 0.3, 0, c * 0.85], 'out', s * 0.05, c * 0.3);
        },
        manipulator_arm(F: M4, _p: DetailPart, [a, b, c]: V3): void { // a dark base plate, a turret, two booms standing out with an elbow joint between them, and the end effector
            const s = Math.min(a, b);
            box(F, 'dark', [0, 0, c * 0.03], [a, b, c * 0.06]);
            cyl(F, 'cyl', 'frame', [0, 0, c * 0.1], 'out', s * 0.3, c * 0.08);
            box(F, 'plate', [0, 0, c * 0.32], [s * 0.25, s * 0.25, c * 0.36]);
            cyl(F, 'cyl', 'frame', [0, 0, c * 0.52], 'across', s * 0.18, b * 0.4);
            box(F, 'plate', [a * 0.1, 0, c * 0.72], [s * 0.2, s * 0.2, c * 0.36]);
            cyl(F, 'cyl', 'nozzle', [a * 0.1, 0, c * 0.95], 'out', s * 0.15, c * 0.1);
        },
        propellant_tank(F: M4, _p: DetailPart, [a, b, c]: V3): void { // two cradle saddles, a tank lying along the hull with domed ends, straps over the saddles and a valve head on top
            const r = Math.min(b * 0.45, c * 0.4), oz = c * 0.95 - r;
            for (const e of [-1, 1]) box(F, 'dark', [e * a * 0.3, 0, oz / 2], [a * 0.12, b, oz]);
            cyl(F, 'cyl', 'plate', [0, 0, oz], 'along', r, a * 0.7);
            for (const e of [-1, 1]) cyl(F, 'sphere', 'plate', [e * a * 0.35, 0, oz], 'along', r, a * 0.3);
            for (const e of [-1, 1]) cyl(F, 'tube', 'frame', [e * a * 0.3, 0, oz], 'along', r * 1.04, a * 0.04);
            cyl(F, 'cyl', 'nozzle', [0, 0, oz + r + c * 0.025], 'out', Math.min(a * 0.05, b * 0.08), c * 0.05);
        },
        coolant_pump(F: M4, _p: DetailPart, [a, b, c]: V3): void { // a skid, a motor drum lying along the hull, the pump casing at its +along end, and its two pipes standing out with flanges
            const r = Math.min(b * 0.35, c * 0.3), oz = c * 0.15 + r, top = c * 0.15 + 2 * r, pr = Math.min(a * 0.05, b * 0.08);
            box(F, 'dark', [0, 0, c * 0.075], [a, b, c * 0.15]);
            cyl(F, 'cyl', 'plate', [-a * 0.15, 0, oz], 'along', r, a * 0.6);
            box(F, 'frame', [a * 0.32, 0, oz], [a * 0.3, b * 0.8, 2 * r]);
            for (const e of [-1, 1]) {
                cyl(F, 'cyl', 'frame', [a * 0.32, e * b * 0.25, (top + c * 0.9) / 2], 'out', pr, c * 0.9 - top);
                cyl(F, 'cyl', 'nozzle', [a * 0.32, e * b * 0.25, c * 0.95], 'out', pr * 1.5, c * 0.1);
            }
        },
        service_bay(F: M4, _p: DetailPart, [a, b, c]: V3, lit: number): void { // a raised wall block with one recessed doorway; jambs and head eased in three steps on a quarter-cosine (D-V3-57: all boxes), a lamp over the door (P-DETAIL-BAY-01)
            const span = (fin: Finish, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, color?: V3): void =>
                box(F, fin, [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], [x1 - x0, y1 - y0, z1 - z0], color);
            const dw = Math.min(4, a * 0.4), dh = Math.min(6, b * 0.6);
            const y0 = -b / 2 + Math.min(1, b * 0.12), y1 = y0 + dh;
            const j = Math.min(0.9, dw * 0.25, (a - dw) / 4, b * 0.1), dep = c * 0.6;
            const xl = -dw / 2 - j, xr = dw / 2 + j;
            span('plate', -a / 2, xl, -b / 2, b / 2, 0, c);
            span('plate', xr, a / 2, -b / 2, b / 2, 0, c);
            span('plate', xl, xr, y1 + j, b / 2, 0, c);
            span('plate', xl, xr, -b / 2, y0, 0, c);
            for (let k = 0; k < 3; k++) {
                const th = ((k + 0.5) * Math.PI) / 6, top = c - dep * (1 - Math.cos(th));
                span('plate', xl + (k * j) / 3, xl + ((k + 1) * j) / 3, y0, y1 + j, 0, top);
                span('plate', xr - ((k + 1) * j) / 3, xr - (k * j) / 3, y0, y1 + j, 0, top);
                span('plate', -dw / 2, dw / 2, y1 + j - ((k + 1) * j) / 3, y1 + j - (k * j) / 3, 0, top);
            }
            span('dark', -dw / 2, dw / 2, y0, y1, 0, c - dep);
            span('frame', -0.04, 0.04, y0, y1, c - dep, c - dep + 0.04);
            span('glow', -dw * 0.4, dw * 0.4, y1 - 0.25, y1 - 0.1, c - dep, c - dep + 0.08, glow(lit, 0xffb45a));
        },
        bay_gallery(F: M4, p: DetailPart, [a, b, c]: V3): void { // a deck on brackets with a guard rail on the `sign` edge, linking a run of service bays (P-DETAIL-BAY-01)
            const span = (fin: Finish, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): void =>
                box(F, fin, [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], [x1 - x0, y1 - y0, z1 - z0]);
            const s = p.sign < 0 ? -1 : 1, ry = s * (b / 2 - 0.06);
            span('plate', -a / 2, a / 2, -b / 2, b / 2, c * 0.62, c * 0.72);
            const n = Math.max(1, Math.round(a / 3)), w = Math.min(0.3, a / 4);
            for (let i = 0; i < n; i++) { const x = -a / 2 + ((i + 0.5) * a) / n; span('dark', x - w / 2, x + w / 2, -b * 0.45, b * 0.45, 0, c * 0.62); }
            const m = Math.max(1, Math.round(a / 2));
            for (let i = 0; i < m; i++) { const x = -a / 2 + ((i + 0.5) * a) / m; span('frame', x - 0.04, x + 0.04, ry - 0.04, ry + 0.04, c * 0.72, c - 0.1); }
            span('frame', -a / 2, a / 2, ry - 0.05, ry + 0.05, c - 0.1, c);
        },
        habitat_block(F: M4, _p: DetailPart, [a, b, c]: V3, lit: number): void { // stepped Nous residence block with two warm occupancy light bands (D-V3-61, P-DETAIL-CITY-01)
            const span = (fin: Finish, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, color?: V3): void =>
                box(F, fin, [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], [x1 - x0, y1 - y0, z1 - z0], color);
            span('dark', -a / 2, a / 2, -b / 2, b / 2, 0, c * 0.16);
            span('plate', -a * 0.46, a * 0.46, -b * 0.44, b * 0.44, c * 0.16, c * 0.58);
            span('plate', -a * 0.36, a * 0.36, -b * 0.40, b * 0.20, c * 0.58, c * 0.92);
            span('frame', -a * 0.30, a * 0.30, -b * 0.34, b * 0.14, c * 0.92, c);
            span('glow', -a * 0.42, a * 0.42, b * 0.44, b * 0.48, c * 0.32, c * 0.44, glow(lit, 0xe8a85c));
            span('glow', -a * 0.32, a * 0.32, b * 0.20, b * 0.24, c * 0.70, c * 0.82, glow(lit, 0xe8a85c));
        },
        exchange_block(F: M4, _p: DetailPart, [a, b, c]: V3, lit: number): void { // AI trade exchange hall (compute, data, models, skills, parts) with piers, recessed hall, canopy and lit fascia (D-V3-61, P-DETAIL-CITY-01)
            const span = (fin: Finish, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, color?: V3): void =>
                box(F, fin, [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], [x1 - x0, y1 - y0, z1 - z0], color);
            span('dark', -a / 2, a / 2, -b / 2, b / 2, 0, c * 0.15);
            span('plate', -a * 0.48, -a * 0.28, -b * 0.45, b * 0.42, c * 0.15, c * 0.78);
            span('plate', a * 0.28, a * 0.48, -b * 0.45, b * 0.42, c * 0.15, c * 0.78);
            span('dark', -a * 0.28, a * 0.28, -b * 0.45, b * 0.24, c * 0.15, c * 0.78);
            span('frame', -a * 0.48, a * 0.48, -b * 0.45, b * 0.45, c * 0.78, c * 0.92);
            span('plate', -a * 0.40, a * 0.40, -b * 0.38, b * 0.30, c * 0.92, c);
            span('glow', -a * 0.42, a * 0.42, b * 0.45, b * 0.49, c * 0.80, c * 0.90, glow(lit, 0xd8b46a));
        },
        city_walk(F: M4, _p: DetailPart, [a, b, c]: V3, lit: number): void { // curved promenade deck with side curbs and centre wayfinding strip (D-V3-61, P-DETAIL-CITY-01)
            const span = (fin: Finish, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, color?: V3): void =>
                box(F, fin, [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], [x1 - x0, y1 - y0, z1 - z0], color);
            span('dark', -a / 2, a / 2, -b / 2, b / 2, 0, c * 0.45);
            span('plate', -a / 2, a / 2, -b * 0.42, b * 0.42, c * 0.45, c * 0.72);
            span('frame', -a / 2, a / 2, -b / 2, -b * 0.42, c * 0.45, c);
            span('frame', -a / 2, a / 2, b * 0.42, b / 2, c * 0.45, c);
            span('glow', -a * 0.48, a * 0.48, -b * 0.05, b * 0.05, c * 0.72, c * 0.82, glow(lit, 0xcba267));
        },
        garden_court(F: M4, _p: DetailPart, [a, b, c]: V3): void { // scenery green court inside stone curbs (D-V3-61, P-DETAIL-CITY-01)
            const span = (fin: Finish, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, color?: V3): void =>
                box(F, fin, [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], [x1 - x0, y1 - y0, z1 - z0], color);
            span('dark', -a / 2, a / 2, -b / 2, b / 2, 0, c * 0.30);
            span('frame', -a / 2, a / 2, -b / 2, -b * 0.42, c * 0.30, c * 0.58);
            span('frame', -a / 2, a / 2, b * 0.42, b / 2, c * 0.30, c * 0.58);
            span('frame', -a / 2, -a * 0.42, -b * 0.42, b * 0.42, c * 0.30, c * 0.58);
            span('frame', a * 0.42, a / 2, -b * 0.42, b * 0.42, c * 0.30, c * 0.58);
            span('plate', -a * 0.42, a * 0.42, -b * 0.42, b * 0.42, c * 0.30, c * 0.52, hexLinear(0x4d5d44));
            span('plate', -a * 0.24, a * 0.24, -b * 0.24, b * 0.24, c * 0.52, c, hexLinear(0x5b6c4f));
        },
        water_channel(F: M4, _p: DetailPart, [a, b, c]: V3): void { // scenery water channel between stone embankments (D-V3-61, P-DETAIL-CITY-01)
            const span = (fin: Finish, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, color?: V3): void =>
                box(F, fin, [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], [x1 - x0, y1 - y0, z1 - z0], color);
            span('dark', -a / 2, a / 2, -b / 2, b / 2, 0, c * 0.35);
            span('frame', -a / 2, a / 2, -b / 2, -b * 0.38, c * 0.35, c);
            span('frame', -a / 2, a / 2, b * 0.38, b / 2, c * 0.35, c);
            span('plate', -a / 2, a / 2, -b * 0.38, b * 0.38, c * 0.35, c * 0.78, hexLinear(0x385264));
        },
    } satisfies Record<DetailKind, (F: M4, p: DetailPart, s: V3, lit: number, seg: number) => void>;
}

// ── frames (scene.js wingFrame / axisFrame) ─────────────────────────────────

const wAng = (a: WingLayout, u: number): number => a.th + (u * a.span) / 2;
const wX = (a: WingLayout, u: number): number => a.x + u * a.tw;
const wTan = (a: WingLayout, u: number, r: number): V3 => { const g = wAng(a, u); return norm([a.tw, (-r * Math.sin(g) * a.span) / 2, (r * Math.cos(g) * a.span) / 2]); };

export function wingFrame(a: WingLayout, u: number, face: 'inner' | 'outer' | 'side', across: number, sign: number): M4 {
    const ang = wAng(a, u), t = wTan(a, u, a.R), rh: V3 = [0, Math.cos(ang), Math.sin(ang)];
    if (face === 'side') {
        const n = norm(add(scale(XAX, sign), scale(t, -sign * t[0])));
        return basis(t, n, radial((a.rIn + a.rOut) / 2 + across, ang, wX(a, u) + (sign * a.W) / 2));
    }
    const f = face === 'inner' ? -1 : 1;
    return basis(t, scale(rh, f), radial(f < 0 ? a.rIn : a.rOut, ang, wX(a, u) + across));
}
/**
 * A plant module's surface frame: e1 along the spine (+x), e3 out of the face. u ∈ [−1, 1] along the
 * module; on the inner / outer face `across` is along its width (0, −sin a, cos a), on a side (sign ±1,
 * at ±width/2) it is out from the box's middle radius.
 */
export function plantFrame(p: PlantLayout, m: PlantModuleLayout, u: number, face: 'inner' | 'outer' | 'side', across: number, sign: number): M4 {
    const a = m.angle, x = p.xc + (u * (p.x1 - p.x0)) / 2;
    if (face === 'side') return basis(XAX, [0, -sign * Math.sin(a), sign * Math.cos(a)], plantPoint(a, x, (p.rIn + p.rOut) / 2 + across, sign * p.halfWidth));
    const f = face === 'inner' ? -1 : 1;
    return basis(XAX, [0, f * Math.cos(a), f * Math.sin(a)], plantPoint(a, x, f < 0 ? p.rIn : p.rOut, across));
}
export function axisFrame(r: number, angDeg: number, x: number): M4 {
    const ang = angDeg * DEG;
    return basis(XAX, [0, Math.cos(ang), Math.sin(ang)], radial(r, ang, x));
}

const SEGMENTED = new Set<DetailKind>(['plating_band', 'window_row', 'conduit', 'truss', 'radiator_fin', 'edge_light', 'robot_rail', 'bay_gallery', 'city_walk', 'water_channel']); // long parts follow the wing's curve
const WRAPPED = new Set<DetailKind>(['plating_band']);

export type DetailLayout = {
    instances: DetailInstance[];
    /** Parts placed, and parts not placed (in a file whose area is neither a wing, a plant module, the spine nor the hub). */
    built: number;
    skipped: number;
    /** Every frame a part was built in (for checks): [area, frame]. */
    frames: { area: string; slot: 'inner' | 'outer' | 'side' | 'axis'; F: M4; r: number }[];
};

/** P-CREWDETAIL-02: every part of every file, placed and built. Pure. `lengths`: each wing's length (m). */
export function layoutDetails(l: CrewLayout, details: readonly DetailFile[], lengths: ReadonlyMap<string, number>): DetailLayout {
    const instances: DetailInstance[] = [];
    const frames: DetailLayout['frames'] = [];
    let cur = { area: '', slot: 'axis' as DetailLayout['frames'][number]['slot'], r: 0 };
    const emit: Emit = (F, prim, fin, at, q, s, color) => {
        instances.push({ prim, fin, m: mul(F, compose(at, q ?? QI, s)), color: color ?? hexLinear(FINISH_COLOR[fin]) });
    };
    const B = builders(emit);
    const build = (F: M4, p: DetailPart, s: V3, lit: number, seg: number): void => { frames.push({ ...cur, F }); B[p.kind](F, p, s, lit, seg); };
    const wings = new Map(l.wings.map((w) => [w.id, w]));
    const spineR = l.spine.r, hubR = l.hub.r, hubXc = (l.hub.x0 + l.hub.x1) / 2;
    let built = 0, skipped = 0;
    for (const d of details) {
        const wm = /^wing:(.+)$/.exec(d.area);
        const a = wm ? wings.get(wm[1]) : undefined;
        if (wm && !a) continue;
        const pm = /^plant:(\d{1,6})$/.exec(d.area);
        const mod = pm && l.plant ? l.plant.modules.find((q) => q.section === Number(pm[1])) : undefined;
        if (pm && !mod) continue;
        // the face a part stands on: a wing's (curved) or a plant module's (straight), the same rules on both
        const surf = a
            ? { frame: (u: number, f: 'inner' | 'outer' | 'side', ac: number, sg: number) => wingFrame(a, u, f, ac, sg), half: (lengths.get(a.id) ?? a.R * a.span) / 2, W: a.W, rIn: a.rIn, rOut: a.rOut }
            : mod && l.plant
              ? { frame: (u: number, f: 'inner' | 'outer' | 'side', ac: number, sg: number) => plantFrame(l.plant!, mod, u, f, ac, sg), half: (l.plant.x1 - l.plant.x0) / 2, W: 2 * l.plant.halfWidth, rIn: l.plant.rIn, rOut: l.plant.rOut }
              : null;
        for (const p of d.parts) {
            const size: V3 = [0, 1, 2].map((i) => Math.max(0.05, Math.min(200, p.size[i] || 0))) as V3;
            if (surf) {
                const half = surf.half, u = Math.max(-1, Math.min(1, p.u));
                if (p.kind === 'hull_rib') {
                    const t = size[0], so = size[2], depth = surf.rOut - surf.rIn;
                    cur = { area: d.area, slot: 'inner', r: surf.rIn }; build(surf.frame(u, 'inner', 0, 1), p, [t, surf.W + 2 * so, so], p.lit, 0);
                    cur = { area: d.area, slot: 'outer', r: surf.rOut }; build(surf.frame(u, 'outer', 0, 1), p, [t, surf.W + 2 * so, so], p.lit, 0);
                    cur = { area: d.area, slot: 'side', r: 0 };
                    for (const s of [-1, 1]) build(surf.frame(u, 'side', 0, s), p, [t, depth, so], p.lit, 0);
                    built++;
                    continue;
                }
                const face = p.face === 'inner' || p.face === 'side' ? p.face : 'outer';
                const n = SEGMENTED.has(p.kind) ? Math.max(1, Math.ceil(size[0] / 6)) : 1, seg = size[0] / n;
                cur = { area: d.area, slot: face, r: face === 'inner' ? surf.rIn : face === 'outer' ? surf.rOut : 0 };
                for (let k = 0; k < n; k++) {
                    const uk = (u * half - size[0] / 2 + (k + 0.5) * seg) / half;
                    build(surf.frame(uk, face, p.across, p.sign), p, [seg, size[1], size[2]], p.lit, k);
                }
                built++;
            } else if (d.area === 'spine' || d.area === 'hub') {
                const r = d.area === 'hub' ? hubR : spineR, x = p.x + (d.area === 'hub' ? hubXc : 0);
                cur = { area: d.area, slot: 'axis', r };
                if (p.kind === 'hull_rib') {
                    const nb = 24, so = size[2], len = ((2 * Math.PI * (r + so / 2)) / nb) * 1.04;
                    for (let k = 0; k < nb; k++) build(axisFrame(r, (k * 360) / nb, x), p, [size[0], len, so], p.lit, 0);
                    built++;
                    continue;
                }
                const n = WRAPPED.has(p.kind) ? Math.max(1, Math.ceil(size[1] / 4)) : 1, w = size[1] / n;
                for (let k = 0; k < n; k++) build(axisFrame(r, p.angle + ((k + 0.5) * w - size[1] / 2) / r / DEG, x), p, [size[0], w, size[2]], p.lit, k);
                built++;
            } else skipped++;
        }
    }
    return { instances, built, skipped, frames };
}

/** One part built in its own frame (identity), the pieces as the layout would emit them there (for checks, P-DETAIL-BAY-01). */
export function buildLocal(p: DetailPart, size: V3, lit = p.lit, seg = 0): DetailInstance[] {
    const out: DetailInstance[] = [];
    const B = builders((F, prim, fin, at, q, s, color) => { out.push({ prim, fin, m: mul(F, compose(at, q ?? QI, s)), color: color ?? hexLinear(FINISH_COLOR[fin]) }); });
    B[p.kind]([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], p, size, lit, seg);
    return out;
}

/** The point and axes of a frame (for checks). */
export const frameAxes = (F: M4): { e1: V3; e2: V3; e3: V3; at: V3 } => ({ e1: [F[0], F[1], F[2]], e2: [F[4], F[5], F[6]], e3: [F[8], F[9], F[10]], at: [F[12], F[13], F[14]] });
export { sub as v3sub };
