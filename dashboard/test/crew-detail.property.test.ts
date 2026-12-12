/**
 * Property tests for the structure detail of the crew-built Grid (crew-detail.ts), generated inputs
 * only. P-CREWDETAIL-01, P-CREWDETAIL-02 — verification/PROPERTIES.md. The frame checks below (orthonormal,
 * right-handed, on the hull) are not a registered property: they need trigonometry Lean cannot state
 * here; TS = Rust is the parity fixture. Seed: FC_SEED, else random; printed. Cases: PBT_RUNS, else 1000.
 */
import fs from 'node:fs';
import path from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { layoutCrew, parseCrewModel } from '@/components/worldmap/crew-layout';
import { addressHash, buildLocal, DETAIL_KINDS, frameAxes, layoutDetails, MAX_DETAIL_PARTS, parseDetails, type DetailInstance, type DetailKind } from '@/components/worldmap/crew-detail';
import { crewModelArbWith } from './crew-model-arb';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = process.env.PBT_RUNS ? Number(process.env.PBT_RUNS) : 1000;
console.log(`[crew-detail properties] seed=${SEED} runs=${RUNS}`);
const opts = { seed: SEED, numRuns: RUNS };
const EPS = 1e-9;

const rawPart = fc.oneof(
    { weight: 6, arbitrary: fc.record({ kind: fc.constantFrom(...DETAIL_KINDS), size: fc.array(fc.oneof(fc.double({ noNaN: false }), fc.string(), fc.constant(null)), { minLength: 3, maxLength: 4 }), lit: fc.option(fc.oneof(fc.double(), fc.string()), { nil: undefined }) }) },
    { weight: 1, arbitrary: fc.record({ kind: fc.oneof(fc.string(), fc.constant('Antenna')), size: fc.array(fc.double(), { maxLength: 4 }) }) },
    { weight: 1, arbitrary: fc.record({ kind: fc.constantFrom(...DETAIL_KINDS), size: fc.array(fc.double(), { maxLength: 2 }) }) },
    { weight: 1, arbitrary: fc.anything() },
);
const valid = (p: unknown): boolean =>
    typeof p === 'object' && p !== null && !Array.isArray(p) && (DETAIL_KINDS as readonly string[]).includes((p as { kind: unknown }).kind as string) && Array.isArray((p as { size: unknown }).size) && ((p as { size: unknown[] }).size).length >= 3;

describe('crew detail properties', () => {
    // P-CREWDETAIL-01: the first MAX_DETAIL_PARTS (1000) parts of a file, and of those exactly the well-formed ones, in order.
    it('P-CREWDETAIL-01: a file keeps at most its first 1000 parts, exactly the well-formed ones, in order, and never throws', () => {
        fc.assert(
            fc.property(fc.array(fc.record({ area: fc.constantFrom('hub', 'spine', 'wing:A', 'nowhere'), parts: fc.oneof(fc.array(rawPart, { maxLength: 30 }), fc.constant('not parts')), n: fc.nat(1100) }), { maxLength: 4 }), (files) => {
                // some files are long: pad with well-formed parts past the cap
                const raw = files.map((f) => ({ area: f.area, parts: Array.isArray(f.parts) && f.n > 980 ? [...Array(f.n).fill({ kind: 'hatch', size: [1, 1, 0.3] }), ...f.parts] : f.parts }));
                const got = parseDetails(raw)!;
                expect(got).toHaveLength(raw.length);
                // the same checks as plain comparisons (thousands per case: one expect each made the suite time out on CI);
                // the first failing check is named in the assertion
                let bad: string | null = null;
                raw.forEach((f, i) => {
                    const head = Array.isArray(f.parts) ? f.parts.slice(0, MAX_DETAIL_PARTS) : [];
                    const want = head.filter(valid);
                    if (got[i].parts.length !== want.length) bad ??= `file ${i}: ${got[i].parts.length} parts kept, want ${want.length}`;
                    if (got[i].parts.length > MAX_DETAIL_PARTS) bad ??= `file ${i}: more than ${MAX_DETAIL_PARTS} parts`;
                    got[i].parts.forEach((p, k) => {
                        if (p.kind !== (want[k] as { kind: string } | undefined)?.kind) bad ??= `file ${i} part ${k}: kind ${p.kind}`;
                        if (!(p.lit >= 0 && p.lit <= 1)) bad ??= `file ${i} part ${k}: lit ${p.lit}`;
                        for (const v of [...p.size, p.u, p.across, p.x, p.angle]) if (!Number.isFinite(v)) bad ??= `file ${i} part ${k}: non-finite ${v}`;
                    });
                });
                expect(bad).toBeNull();
            }),
            opts,
        );
        fc.assert(fc.property(fc.anything(), (x) => { const r = parseDetails(x); expect(r === null || Array.isArray(r)).toBe(true); }), opts);
        expect(parseDetails('files')).toBeNull();
    });

    it('every part is placed in an orthonormal right-handed frame on its hull, and counted once', () => {
        fc.assert(
            fc.property(crewModelArbWith(1), (model) => {
                const m = parseCrewModel({ model })!;
                const l = layoutCrew(m);
                const wings = new Map(l.wings.map((w) => [w.id, w]));
                for (const { area, slot, F, r } of l.details.frames) {
                    const { e1, e2, e3, at } = frameAxes(F);
                    const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
                    for (const e of [e1, e2, e3]) expect(Math.abs(dot(e, e) - 1)).toBeLessThan(1e-9);
                    expect(Math.abs(dot(e1, e2)) + Math.abs(dot(e2, e3)) + Math.abs(dot(e1, e3))).toBeLessThan(1e-9);
                    const det = e1[0] * (e2[1] * e3[2] - e2[2] * e3[1]) - e1[1] * (e2[0] * e3[2] - e2[2] * e3[0]) + e1[2] * (e2[0] * e3[1] - e2[1] * e3[0]);
                    expect(det).toBeGreaterThan(1 - 1e-9);
                    const pm = /^plant:/.test(area) ? l.plant!.modules.find((q) => `plant:${q.section}` === area.replace(/^plant:0+(?=\d)/, 'plant:')) : undefined;
                    if (/^plant:/.test(area)) {
                        // a plant module is flat: on its face, the distance along its normal is the face's; on a side, along its width
                        expect(pm).toBeDefined();
                        const n = [0, Math.cos(pm!.angle), Math.sin(pm!.angle)], t = [0, -Math.sin(pm!.angle), Math.cos(pm!.angle)];
                        if (slot !== 'side') expect(Math.abs(dot(n, at) - r)).toBeLessThan(1e-6 * (1 + r));
                        else expect(Math.abs(Math.abs(dot(t, at)) - l.plant!.halfWidth)).toBeLessThan(1e-6 * (1 + l.plant!.halfWidth));
                        // (along it a part may run past the module's ends, as on a wing: a part longer than its face)
                    } else if (slot !== 'side') expect(Math.abs(Math.hypot(at[1], at[2]) - r)).toBeLessThan(1e-6 * (1 + r)); // on its face / the axis tube
                    if (slot === 'inner' || slot === 'outer') {
                        // e3 points out of the face: away from the spine axis on the outer face, toward it on the inner
                        const out = dot(e3, [0, at[1], at[2]]);
                        expect(slot === 'outer' ? out > 0 : out < 0).toBe(true);
                    }
                    if (area.startsWith('wing:')) expect(wings.has(area.slice(5))).toBe(true);
                }
                // counted once: built + skipped = the parts of files the viewer reads (a file for a wing it lacks is not read)
                // (nor a file for a plant module it lacks: plant:<n>, n its module's section)
                const plantN = (a: string) => /^plant:(\d{1,6})$/.exec(a);
                const hasModule = (a: string) => !!l.plant && l.plant.modules.some((q) => q.section === Number(plantN(a)![1]));
                const read = m.details.filter((d) => (!/^wing:./.test(d.area) || wings.has(d.area.slice(5))) && (!plantN(d.area) || hasModule(d.area))).reduce((n, d) => n + d.parts.length, 0);
                expect(l.details.built + l.details.skipped).toBe(read);
                expect(l.details.skipped).toBe(m.details.filter((d) => d.area !== 'spine' && d.area !== 'hub' && !/^wing:./.test(d.area) && !plantN(d.area)).reduce((n, d) => n + d.parts.length, 0));
            }),
            opts,
        );
    });

    it('places all 2,299 parts of the published Genesis (regression on the real data)', () => {
        const l = layoutCrew(parseCrewModel(JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../viz-rs/fixtures/genesis.json'), 'utf8')))!);
        expect(l.details.built).toBe(2299);
        expect(l.details.skipped).toBe(0);
        expect(l.details.instances.length).toBeGreaterThan(40000);
    });
});

// P-CREWDETAIL-02. The kinds the crew publishes (builder packages/model/src/detail.ts DETAIL_KINDS, 2026-12-11),
// and the fewest pieces each one's builder draws whatever its sizes: the same table as `minPieces` in
// verification/lean/Verification/CrewDetail.lean.
const CREW_KINDS = ['hull_rib', 'plating_band', 'window_row', 'antenna', 'sensor_dish', 'radiator_fin', 'docking_port', 'thruster', 'truss', 'beacon', 'conduit', 'hatch', 'vent_grille', 'edge_light', 'status_light', 'gyro_housing', 'address_plate', 'hull_camera', 'grapple_fixture', 'robot_rail', 'star_tracker', 'laser_link', 'power_coupling', 'manipulator_arm', 'propellant_tank', 'coolant_pump', 'service_bay', 'bay_gallery', 'habitat_block', 'exchange_block', 'city_walk', 'garden_court', 'water_channel'];
const MIN_PIECES: Record<DetailKind, number> = {
    hull_rib: 2, plating_band: 1, window_row: 2, antenna: 6, sensor_dish: 5, radiator_fin: 4, docking_port: 5, thruster: 5, truss: 9, beacon: 2, conduit: 3, hatch: 6,
    vent_grille: 6, edge_light: 2, status_light: 2, gyro_housing: 7, address_plate: 4, hull_camera: 4, grapple_fixture: 7, robot_rail: 4,
    star_tracker: 4, laser_link: 6, power_coupling: 5,
    manipulator_arm: 6, propellant_tank: 8, coolant_pump: 7,
    service_bay: 16, bay_gallery: 4,
    habitat_block: 6, exchange_block: 7, city_walk: 5, garden_court: 7, water_channel: 4,
};

describe('P-CREWDETAIL-02: every kind the crew publishes is drawn', () => {
    it('the view knows exactly the crew\'s 33 kinds', () => {
        expect([...DETAIL_KINDS].sort()).toEqual([...CREW_KINDS].sort());
    });

    it('a well-formed part of any kind, on a wing face, a plant module, the spine or the hub, is drawn with at least its fewest pieces, all finite', () => {
        const part = fc.record({
            kind: fc.constantFrom(...CREW_KINDS),
            size: fc.tuple(fc.double({ min: -5, max: 400, noNaN: true }), fc.double({ min: -5, max: 300, noNaN: true }), fc.double({ min: -5, max: 60, noNaN: true })),
            lit: fc.option(fc.double({ min: -1, max: 2, noNaN: true }), { nil: undefined }),
            u: fc.double({ min: -1.5, max: 1.5, noNaN: true }),
            across: fc.double({ min: -30, max: 30, noNaN: true }),
            face: fc.constantFrom('inner', 'outer', 'side', undefined),
            sign: fc.constantFrom(-1, 1),
            x: fc.double({ min: -300, max: 300, noNaN: true }),
            angle: fc.double({ min: -400, max: 400, noNaN: true }),
            label: fc.option(fc.string({ maxLength: 40 }), { nil: undefined }),
            parcel: fc.option(fc.string({ maxLength: 12 }), { nil: undefined }),
        }, { requiredKeys: ['kind', 'size'] });
        fc.assert(
            fc.property(crewModelArbWith(1), part, fc.nat(), (model, raw, pick) => {
                const m = parseCrewModel({ model })!;
                const l = layoutCrew(m);
                const areas = ['spine', 'hub', ...l.wings.map((w) => `wing:${w.id}`), ...(l.plant ? l.plant.modules.map((q) => `plant:${q.section}`) : [])];
                const area = areas[pick % areas.length];
                const files = parseDetails([{ area, parts: [raw] }])!;
                expect(files[0].parts).toHaveLength(1);
                const d = layoutDetails(l, files, new Map(m.wings.map((w) => [w.id, w.length])));
                expect(d.built).toBe(1);
                expect(d.skipped).toBe(0);
                const want = MIN_PIECES[raw.kind as DetailKind];
                if (d.instances.length < want) throw new Error(`${raw.kind} on ${area}: ${d.instances.length} pieces, want at least ${want}`);
                for (const i of d.instances) if (![...i.m, ...i.color].every(Number.isFinite)) throw new Error(`${raw.kind} on ${area}: a non-finite piece`);
            }),
            opts,
        );
    });

    it('an address plate\'s marks come from its label alone (the same label, the same marks), as the viewer reads it: label, else parcel', () => {
        fc.assert(
            fc.property(fc.string({ maxLength: 40 }), fc.option(fc.string({ maxLength: 12 }), { nil: undefined }), (label, parcel) => {
                const h = addressHash(label);
                expect(addressHash(label)).toBe(h);
                expect(h >>> 0).toBe(h);
                const [p] = parseDetails([{ area: 'hub', parts: [{ kind: 'address_plate', size: [2, 0.5, 0.1], label, parcel }] }])![0].parts;
                expect(p.mark).toBe(String(label || parcel || ''));
            }),
            opts,
        );
        expect(addressHash('')).toBe(2166136261); // FNV-1a's offset basis
        expect(addressHash('a')).toBe(0xe40c292c); // FNV-1a 32-bit test vector
    });
});

describe('P-CREWDETAIL-03: space thermal radiator wing spacing', () => {
    it('draws unfolded radiator wings spaced at least max(1.5*h, 6) apart, never wrapped on hub or spine', () => {
        const radSize = fc.tuple(fc.double({ min: 0.05, max: 60, noNaN: true }), fc.double({ min: 0.05, max: 80, noNaN: true }), fc.double({ min: 0.05, max: 30, noNaN: true }));
        fc.assert(
            fc.property(crewModelArbWith(1), radSize, fc.constantFrom('hub', 'spine'), fc.double({ min: -200, max: 200, noNaN: true }), fc.double({ min: 0, max: 360, noNaN: true }), (model, [a, b, c], area, x, angle) => {
                const m = parseCrewModel({ model })!;
                const l = layoutCrew(m);
                const files = parseDetails([{ area, parts: [{ kind: 'radiator_fin', size: [a, b, c], x, angle }] }])!;
                const d = layoutDetails(l, files, new Map(m.wings.map((w) => [w.id, w.length])));
                // Never wrapped into multiple curved chunks on hub or spine: exactly 1 frame
                expect(d.frames).toHaveLength(1);
                const panels = d.instances.filter((i) => i.fin === 'white');
                const mh = Math.min(0.5, c * 0.2), h = Math.max(0.1, c - mh), pitch = Math.max(h * 1.5, 6);
                const wantBlades = Math.max(1, Math.floor(b / pitch));
                expect(panels).toHaveLength(wantBlades);
                if (b < pitch) expect(panels).toHaveLength(1);
                if (panels.length > 1) {
                    const { e2 } = frameAxes(d.frames[0].F);
                    const ys = panels.map((p) => p.m[12] * e2[0] + p.m[13] * e2[1] + p.m[14] * e2[2]).sort((u, v) => u - v);
                    for (let i = 1; i < ys.length; i++) expect(ys[i] - ys[i - 1]).toBeGreaterThanOrEqual(pitch - 1e-6);
                }
            }),
            opts,
        );
    });

    it('every Hub Gravity cooler (20x14x20) in published Genesis is one single unfolded radial wing', () => {
        const m = parseCrewModel(JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../viz-rs/fixtures/genesis.json'), 'utf8')))!;
        const l = layoutCrew(m);
        const hubOnly = m.details.filter((f) => f.area === 'hub').map((f) => ({ area: f.area, parts: f.parts.filter((p) => p.kind === 'radiator_fin') }));
        const d = layoutDetails(l, hubOnly, new Map(m.wings.map((w) => [w.id, w.length])));
        expect(d.built).toBe(42);
        expect(d.frames).toHaveLength(42);
        expect(d.instances.filter((i) => i.fin === 'white')).toHaveLength(42);
    });
});

// P-DETAIL-BAY-01. The inward service bays of wings E and F (studio (inner-bays), 2026-12-11; D-V3-60): every piece a
// box inside its part's box. Domain (lead, 2026-12-11): service_bay a 0.2..24, b 0.35..16, c 0.14..6 (max [24, 16, 6]);
// bay_gallery a 0.08..120, b 0.11..3, c 0.36..6 (max [120, 3, 6]). Below those floors the lamp, seam or posts leave the box.
const TOL = 1e-9;
type Aabb = [[number, number], [number, number], [number, number]];
/** A piece as an axis-aligned box in its part's frame, or null if it is not a box (a primitive or a rotation). */
function aabb(i: DetailInstance): Aabb | null {
    const m = i.m;
    if (i.prim !== 'box' || [m[1], m[2], m[4], m[6], m[8], m[9]].some((v) => v !== 0)) return null;
    const s = [m[0], m[5], m[10]], c = [m[12], m[13], m[14]];
    return [0, 1, 2].map((k) => [c[k] - s[k] / 2, c[k] + s[k] / 2]) as Aabb;
}
/** P-DETAIL-BAY-01 on one built part; the first failure, or null. */
function bayEnvelope(kind: 'service_bay' | 'bay_gallery', [a, b, c]: [number, number, number], sign: 1 | -1): string | null {
    const [p] = parseDetails([{ area: 'wing:E', parts: [{ kind, size: [a, b, c], face: 'inner', sign }] }])![0].parts;
    const v = buildLocal(p, [a, b, c]);
    const bay = kind === 'service_bay';
    if ((bay && v.length !== 16) || v.length < 4) return `${kind} [${a},${b},${c}]: ${v.length} pieces`;
    const env = [[-a / 2, a / 2], [-b / 2, b / 2], [0, c]];
    const boxes: Aabb[] = [];
    for (const [n, i] of v.entries()) {
        if (![...i.m, ...i.color].every(Number.isFinite)) return `${kind} [${a},${b},${c}] piece ${n}: not finite`;
        const bb = aabb(i);
        if (!bb) return `${kind} [${a},${b},${c}] piece ${n}: not a box`;
        for (let k = 0; k < 3; k++) {
            if (!(bb[k][1] - bb[k][0] > 0)) return `${kind} [${a},${b},${c}] piece ${n}: axis ${k} not positive ${bb[k]}`;
            if (bb[k][0] < env[k][0] - TOL || bb[k][1] > env[k][1] + TOL) return `${kind} [${a},${b},${c}] piece ${n}: axis ${k} ${bb[k]} outside ${env[k]}`;
        }
        boxes.push(bb);
    }
    if (bay) for (let x = 0; x < 14; x++) for (let y = x + 1; y < 14; y++) {
        const apart = [0, 1, 2].some((k) => Math.min(boxes[x][k][1], boxes[y][k][1]) - Math.max(boxes[x][k][0], boxes[y][k][0]) <= TOL);
        if (!apart) return `service_bay [${a},${b},${c}]: pieces ${x} and ${y} overlap`;
    }
    return null;
}
const dd = (min: number, max: number) => fc.double({ min, max, noNaN: true });

describe('P-DETAIL-BAY-01: the service bay and its gallery stay inside their part', () => {
    it('a service bay of any size in its domain is exactly 16 boxes, finite, positive, inside its box; the 14 wall pieces do not overlap', () => {
        fc.assert(
            fc.property(fc.tuple(dd(0.2, 24), dd(0.35, 16), dd(0.14, 6)), fc.constantFrom(1 as const, -1 as const), (size, sign) => {
                const bad = bayEnvelope('service_bay', size, sign);
                if (bad) throw new Error(bad);
            }),
            opts,
        );
    });

    it('a bay gallery segment of any size in its domain, either rail edge, is at least 4 boxes, finite, positive, inside its box', () => {
        fc.assert(
            fc.property(fc.tuple(dd(0.08, 120), dd(0.11, 3), dd(0.36, 6)), fc.constantFrom(1 as const, -1 as const), (size, sign) => {
                const bad = bayEnvelope('bay_gallery', size, sign);
                if (bad) throw new Error(bad);
            }),
            opts,
        );
    });

    it('a bay gallery follows the wing\'s curve (segmented like a conduit): ceil(a/6) frames on an inner face; a service bay is one', () => {
        fc.assert(
            fc.property(crewModelArbWith(1), dd(0.08, 120), dd(0.2, 24), (model, ga, ba) => {
                const m = parseCrewModel({ model })!;
                const l = layoutCrew(m);
                const area = `wing:${l.wings[0].id}`;
                const files = parseDetails([{ area, parts: [{ kind: 'bay_gallery', size: [ga, 2, 3], face: 'inner' }, { kind: 'service_bay', size: [ba, 8, 2], face: 'inner' }] }])!;
                const d = layoutDetails(l, files, new Map(m.wings.map((w) => [w.id, w.length])));
                expect(d.built).toBe(2);
                expect(d.frames).toHaveLength(Math.max(1, Math.ceil(ga / 6)) + 1);
                expect(d.frames.every((f) => f.slot === 'inner')).toBe(true);
            }),
            opts,
        );
    });
});

type CityKind = 'habitat_block' | 'exchange_block' | 'city_walk' | 'garden_court' | 'water_channel';
const CITY_SPECS: Record<CityKind, { count: number; max: [number, number, number] }> = {
    habitat_block: { count: 6, max: [24, 16, 16] },
    exchange_block: { count: 7, max: [28, 16, 12] },
    city_walk: { count: 5, max: [140, 10, 2] },
    garden_court: { count: 7, max: [28, 18, 2.5] },
    water_channel: { count: 4, max: [140, 8, 1.5] },
};

function cityEnvelope(kind: CityKind, [a, b, c]: [number, number, number], lit: number): string | null {
    const want = CITY_SPECS[kind].count;
    const [p] = parseDetails([{ area: 'wing:A', parts: [{ kind, size: [a, b, c], face: 'inner', lit }] }])![0].parts;
    const v = buildLocal(p, [a, b, c], lit);
    if (v.length !== want) return `${kind} [${a},${b},${c}]: ${v.length} pieces, want ${want}`;
    const env = [[-a / 2, a / 2], [-b / 2, b / 2], [0, c]];
    const boxes: Aabb[] = [];
    for (const [n, i] of v.entries()) {
        if (![...i.m, ...i.color].every(Number.isFinite)) return `${kind} [${a},${b},${c}] piece ${n}: not finite`;
        const bb = aabb(i);
        if (!bb) return `${kind} [${a},${b},${c}] piece ${n}: not a box`;
        for (let k = 0; k < 3; k++) {
            if (!(bb[k][1] - bb[k][0] > 0)) return `${kind} [${a},${b},${c}] piece ${n}: axis ${k} not positive ${bb[k]}`;
            if (bb[k][0] < env[k][0] - TOL || bb[k][1] > env[k][1] + TOL) return `${kind} [${a},${b},${c}] piece ${n}: axis ${k} ${bb[k]} outside ${env[k]}`;
        }
        boxes.push(bb);
    }
    for (let x = 0; x < boxes.length; x++) for (let y = x + 1; y < boxes.length; y++) {
        const apart = [0, 1, 2].some((k) => Math.min(boxes[x][k][1], boxes[y][k][1]) - Math.max(boxes[x][k][0], boxes[y][k][0]) <= TOL);
        if (!apart) return `${kind} [${a},${b},${c}]: pieces ${x} and ${y} overlap`;
    }
    return null;
}

describe('P-DETAIL-CITY-01: the 5 ring-interior AI city kinds stay inside their part as disjoint boxes', () => {
    for (const [kind, spec] of Object.entries(CITY_SPECS) as [CityKind, { count: number; max: [number, number, number] }][]) {
        it(`${kind}: exact count (${spec.count}), finite positive boxes inside envelope, all pairwise disjoint`, () => {
            fc.assert(
                fc.property(fc.tuple(dd(0.05, spec.max[0]), dd(0.05, spec.max[1]), dd(0.05, spec.max[2])), dd(0, 1), (size, lit) => {
                    const bad = cityEnvelope(kind, size, lit);
                    if (bad) throw new Error(bad);
                }),
                opts,
            );
        });
    }

    it('city_walk and water_channel follow the wing curve (ceil(a/6) frames); habitat, exchange and garden are one frame each', () => {
        fc.assert(
            fc.property(crewModelArbWith(1), dd(0.05, 140), dd(0.05, 140), (model, wa, ca) => {
                const m = parseCrewModel({ model })!;
                const l = layoutCrew(m);
                const area = `wing:${l.wings[0].id}`;
                const files = parseDetails([{
                    area,
                    parts: [
                        { kind: 'city_walk', size: [wa, 4, 1], face: 'inner' },
                        { kind: 'water_channel', size: [ca, 3, 1], face: 'inner' },
                        { kind: 'habitat_block', size: [12, 10, 8], face: 'inner' },
                        { kind: 'exchange_block', size: [14, 10, 8], face: 'inner' },
                        { kind: 'garden_court', size: [12, 10, 1.5], face: 'inner' },
                    ],
                }])!;
                const d = layoutDetails(l, files, new Map(m.wings.map((w) => [w.id, w.length])));
                expect(d.built).toBe(5);
                expect(d.frames).toHaveLength(Math.max(1, Math.ceil(wa / 6)) + Math.max(1, Math.ceil(ca / 6)) + 3);
                expect(d.frames.every((f) => f.slot === 'inner')).toBe(true);
            }),
            opts,
        );
    });
});
