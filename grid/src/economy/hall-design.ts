/**
 * D-MONEY-14 (owner, 2026-12-08: "all Nous designs, crew lands"): the Nous that holds a build job
 * designs its hall and sends it on its contract; the Grid Builder Crew checks and lands it.
 *
 * A hall design is the `items` array of the crew's InteriorDoc (noesis-grid-builder
 * packages/model/src/schemas.ts). The Grid checks only the shape and the bounds; the crew's checker
 * alone decides whether a design is buildable, and its reasons come back on a `return` verdict.
 * Spec: docs/superpowers/specs/2026-12-08-nous-hall-design.md.
 */
import { createHash } from 'node:crypto';
import { genesisBaseParcelIds } from '../civic/founding-law.js';

export type Vec3 = readonly [number, number, number];
export interface DesignItem {
    readonly kind: string;
    readonly pos: Vec3;
    readonly size: Vec3;
    readonly rotY?: number;
    readonly color?: string;
    readonly label?: string;
}

export const DESIGN_MAX_ITEMS = 400;
export const DESIGN_MAX_BYTES = 200 * 1024;
export const DESIGN_MAX_PART_M = 60;
export const DESIGN_MAX_LABEL = 80;
const KIND_RE = /^[a-z][a-z0-9_]{0,39}$/;
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const ITEM_KEYS: ReadonlySet<string> = new Set(['kind', 'pos', 'size', 'rotY', 'color', 'label']);

export type ParsedDesign =
    | { ok: true; items: DesignItem[]; text: string; sha256: string }
    | { ok: false; reason: string };

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const isVec3 = (v: unknown): v is [number, number, number] =>
    Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === 'number' && Number.isFinite(x));

function itemProblem(it: unknown, at: string): string | null {
    if (!isObj(it)) return `${at} must be an object`;
    for (const k of Object.keys(it)) if (!ITEM_KEYS.has(k)) return `${at}.${k} is not a design field`;
    if (typeof it.kind !== 'string' || !KIND_RE.test(it.kind)) return `${at}.kind must match ^[a-z][a-z0-9_]{0,39}$`;
    if (!isVec3(it.pos)) return `${at}.pos must be three finite numbers`;
    if (!isVec3(it.size) || !it.size.every((x) => x > 0 && x <= DESIGN_MAX_PART_M)) return `${at}.size must be three numbers, each > 0 and <= ${DESIGN_MAX_PART_M}`;
    if (it.rotY !== undefined && (typeof it.rotY !== 'number' || !Number.isFinite(it.rotY))) return `${at}.rotY must be a finite number`;
    if (it.color !== undefined && (typeof it.color !== 'string' || !COLOR_RE.test(it.color))) return `${at}.color must match #rrggbb`;
    if (it.label !== undefined && (typeof it.label !== 'string' || it.label.length > DESIGN_MAX_LABEL)) return `${at}.label must be text of at most ${DESIGN_MAX_LABEL} characters`;
    return null;
}

/**
 * The canonical form: each item's keys in the fixed order kind, pos, size, rotY, color, label,
 * absent optional keys omitted. Its JSON text is what the Grid stores and hashes.
 */
function canonical(it: DesignItem): DesignItem {
    return {
        kind: it.kind, pos: [it.pos[0], it.pos[1], it.pos[2]], size: [it.size[0], it.size[1], it.size[2]],
        ...(it.rotY !== undefined ? { rotY: it.rotY } : {}),
        ...(it.color !== undefined ? { color: it.color } : {}),
        ...(it.label !== undefined ? { label: it.label } : {}),
    };
}

/** Parse a design sent over the wire: the canonical items, their text and its sha256, or why not. */
export function parseHallDesign(raw: unknown): ParsedDesign {
    if (!Array.isArray(raw)) return { ok: false, reason: 'items must be an array of design items' };
    if (raw.length < 1 || raw.length > DESIGN_MAX_ITEMS) return { ok: false, reason: `items must hold 1 to ${DESIGN_MAX_ITEMS} design items` };
    for (let i = 0; i < raw.length; i++) {
        const why = itemProblem(raw[i], `items[${i}]`);
        if (why) return { ok: false, reason: why };
    }
    const items = (raw as DesignItem[]).map(canonical);
    const text = JSON.stringify(items);
    if (Buffer.byteLength(text, 'utf8') > DESIGN_MAX_BYTES) return { ok: false, reason: `the design is larger than ${DESIGN_MAX_BYTES} bytes` };
    return { ok: true, items, text, sha256: createHash('sha256').update(text).digest('hex') };
}

/** What a Nous needs to design a base hall (the crew's checker teaches it the rest). */
export const BASE_HALL_BRIEF = Object.freeze({
    room: { x: [-20, 20], y: [0, 4.35], z: [-10, 10] },
    rules: [
        'The room is 40 m long (x from -20 to 20), 20 m wide (z from -10 to 10) and 4.35 m high (y from 0).',
        'pos is the centre of each part\'s box, so a floor part has y = size_y / 2.',
        'The room needs one door on an end wall (for example x = -19.85).',
        'Solid parts must not overlap.',
        'Every floor part must be reachable from the door by a 0.6 m walkway.',
        'Labels name what each part serves.',
        // The crew's style.palette rule (noesis-grid-builder packages/checker/src/rules/style.ts); its checker wins.
        'Colours: leave color out, or use the lab palette (#ffffff, #f4f8fb, #eef0f2, #d7dadd, #9aa1a8, #2a2f34, #0d0f11). Instrument cyan (#5fd4e6, #8fe6f2, #bff4fb) only on instruments such as control_console and service_desk; amber #ffa53a only on power parts. The Grid catalog\'s finish colours are not this palette.',
    ],
    required_kinds: ['door', 'control_console', 'library_stack', 'service_desk'],
    allowed_kinds: 'the shared kind list plus the civic list; the crew\'s reasons name any kind it does not build',
    send_with: 'procurement_design, then procurement_built',
});

/** The brief for this parcel, or null when it is not a base hall. */
export function designBriefFor(gridName: string, parcelId: string | null): typeof BASE_HALL_BRIEF | null {
    return parcelId !== null && genesisBaseParcelIds(gridName).includes(parcelId) ? BASE_HALL_BRIEF : null;
}
