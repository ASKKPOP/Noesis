/**
 * Property tests for the crew-model layout of the Bevy outside view (crew-layout.ts), generated
 * inputs only. P-CREWLAYOUT-01, 02, 04 — verification/PROPERTIES.md (TypeScript = Rust is the parity fixture,
 * test/crew-layout-parity.test.ts + viz-rs/tests/parity.rs mod crew; not a registered property).
 * Seed: FC_SEED, else random; printed on every run. Cases: PBT_RUNS, else 1000.
 */
import fs from 'node:fs';
import path from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { cellBounds, layoutCrew, parseCrewModel, wingCoords, wingPoint, type CrewLayout, type ParcelCell } from '@/components/worldmap/crew-layout';
import { crewModelArb, crewModelArbWith } from './crew-model-arb';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = process.env.PBT_RUNS ? Number(process.env.PBT_RUNS) : 1000;
console.log(`[crew-layout properties] seed=${SEED} runs=${RUNS}`);
const opts = { seed: SEED, numRuns: RUNS };
const EPS = 1e-6;

const layoutOf = (model: unknown): CrewLayout => {
    const m = parseCrewModel({ model });
    if (!m) throw new Error('a generated model did not parse');
    return layoutCrew(m);
};
/** A point strictly inside a cell, from three numbers in (0, 1). */
const inside = (l: CrewLayout, c: ParcelCell, [a, b, k]: [number, number, number]) => {
    const w = l.wings.find((x) => x.id === c.wing)!;
    const u = c.u0 + (c.u1 - c.u0) * a, r = c.rLo + (c.rHi - c.rLo) * b, across = (k - 0.5) * w.W;
    return { w, u, r, across, p: wingPoint(w, u, r, across) };
};
const frac = fc.double({ min: 0.02, max: 0.98, noNaN: true });

describe('crew layout properties', () => {
    // P-CREWLAYOUT-01: every parcel cell lies inside its wing's shell.
    it('P-CREWLAYOUT-01: every parcel cell lies inside its wing shell', () => {
        fc.assert(
            fc.property(crewModelArb, fc.array(fc.tuple(frac, frac, frac), { minLength: 1, maxLength: 4 }), (model, picks) => {
                const l = layoutOf(model);
                for (const c of l.parcels) {
                    const w = l.wings.find((x) => x.id === c.wing)!;
                    // in the wing's own coordinates: along it, between floor hull and inner hull
                    expect(c.u0).toBeGreaterThanOrEqual(-1 - EPS);
                    expect(c.u1).toBeLessThanOrEqual(1 + EPS);
                    expect(c.u0).toBeLessThan(c.u1);
                    expect(c.rLo).toBeGreaterThan(w.rIn);
                    expect(c.rHi).toBeLessThan(w.rOut);
                    expect(c.rLo).toBeLessThan(c.rHi);
                    expect(w.rIn).toBeGreaterThan(0);
                    // in 3D: every corner is between the hulls; points inside map back inside the shell
                    for (const q of c.corners) {
                        const r = Math.hypot(q[1], q[2]);
                        expect(r).toBeGreaterThanOrEqual(w.rIn - EPS);
                        expect(r).toBeLessThanOrEqual(w.rOut + EPS);
                    }
                    for (const t of picks) {
                        const { p } = inside(l, c, t);
                        const back = wingCoords(w, p);
                        expect(Math.abs(back.u)).toBeLessThanOrEqual(1 + EPS);
                        expect(back.r).toBeGreaterThanOrEqual(w.rIn - EPS);
                        expect(back.r).toBeLessThanOrEqual(w.rOut + EPS);
                        expect(Math.abs(back.across)).toBeLessThanOrEqual(w.W / 2 + EPS);
                    }
                }
            }),
            opts,
        );
    });

    // P-CREWLAYOUT-02: parcel cells do not overlap; each address holds at most one cell.
    it('P-CREWLAYOUT-02: parcel cells do not overlap, one cell per address, every placeable parcel drawn', () => {
        fc.assert(
            fc.property(crewModelArb, fc.tuple(frac, frac, frac), (model, t) => {
                const l = layoutOf(model);
                const addr = new Set<string>();
                for (const c of l.parcels) {
                    const key = `${c.wing}|${c.section}|${c.deck}`;
                    expect(addr.has(key)).toBe(false);
                    addr.add(key);
                }
                // every parcel with a place in its wing is drawn (the first one at each address)
                const wings = new Map(l.wings.map((w) => [w.id, w]));
                const placeable = new Set<string>();
                for (const p of (model as { parcels: { address: { wing: string; section: number; deck: number } }[] }).parcels) {
                    const w = wings.get(p.address.wing);
                    if (w && p.address.section >= 1 && p.address.section <= w.n && p.address.deck >= 1 && p.address.deck <= w.decks) placeable.add(`${w.id}|${p.address.section}|${p.address.deck}`);
                }
                expect(addr).toEqual(placeable);
                for (const a of l.parcels) {
                    // a point inside a lies in a's box and in no other cell of the wing
                    const { w, p } = inside(l, a, t);
                    const back = wingCoords(w, p);
                    const inBox = (c: ParcelCell) => back.u > c.u0 + EPS && back.u < c.u1 - EPS && back.r > c.rLo + EPS && back.r < c.rHi - EPS;
                    expect(inBox(a)).toBe(true);
                    for (const b of l.parcels) {
                        if (b === a || b.wing !== a.wing) continue;
                        const apart = a.u1 <= b.u0 + EPS || b.u1 <= a.u0 + EPS || a.rHi <= b.rLo + EPS || b.rHi <= a.rLo + EPS;
                        expect(apart).toBe(true);
                        expect(inBox(b)).toBe(false);
                    }
                }
            }),
            opts,
        );
    });

    it('P-CREWLAYOUT-02: cell bounds tile the wing: sections and decks meet edge to edge', () => {
        fc.assert(
            fc.property(fc.integer({ min: 1, max: 200 }), fc.integer({ min: 1, max: 10 }), fc.double({ min: 0.5, max: 8, noNaN: true }), fc.double({ min: 20, max: 400, noNaN: true }), (n, decks, h, R) => {
                const a = { R: R + h * decks, deck: h, n };
                for (let s = 1; s <= n; s++) {
                    const c = cellBounds(a, s, 1);
                    if (s > 1) expect(Math.abs(c.u0 - cellBounds(a, s - 1, 1).u1)).toBeLessThan(EPS);
                }
                expect(Math.abs(cellBounds(a, 1, 1).u0 + 1)).toBeLessThan(EPS);
                expect(Math.abs(cellBounds(a, n, 1).u1 - 1)).toBeLessThan(EPS);
                for (let d = 2; d <= decks; d++) expect(Math.abs(cellBounds(a, 1, d).rHi - cellBounds(a, 1, d - 1).rLo)).toBeLessThan(EPS);
            }),
            opts,
        );
    });

    // P-CREWLAYOUT-04: malformed published data is refused whole.
    const breakers: [string, (m: Record<string, unknown>) => void][] = [
        ['a wing with a non-number radius', (m) => { (m.wings as Record<string, unknown>[])[0].floorRadius = 'big'; }],
        ['a wing with decks deeper than its radius', (m) => { const w = (m.wings as Record<string, unknown>[])[0]; w.deckHeight = (w.floorRadius as number); }],
        ['a wing id twice', (m) => { const ws = m.wings as Record<string, unknown>[]; ws.push({ ...ws[0] }); }],
        ['a parcel id twice', (m) => { const ps = m.parcels as Record<string, unknown>[]; ps.push({ ...ps[0] }); }],
        ['a parcel with a hostile id', (m) => { (m.parcels as Record<string, unknown>[])[0].id = '<img src=x>'; }],
        ['a block with an unknown face', (m) => { const e = (m.exteriors as { blocks: Record<string, unknown>[] }[]); e.push({ wing: 'A', blocks: [{ u: 0, across: 0, face: 'top', L: 1, W: 1, H: 1, lit: 0 }] } as never); }],
        ['a spoke end at infinity', (m) => { (m.spokes as Record<string, unknown>[]).push({ id: 'X', wing: 'A', from: { x: 0, radius: 1, angleDeg: 0 }, to: { x: Infinity, radius: 1, angleDeg: 0 }, width: 1 }); }],
        ['a hub that ends before it starts', (m) => { m.hub = { radius: 5, x0: 10, x1: -10, gravityGeneratorX: 0 }; }],
        ['too many wings', (m) => { const ws = m.wings as Record<string, unknown>[]; for (let i = 0; i < 101; i++) ws.push({ ...ws[0], id: `w${i}` }); }],
        ['a parcel with an empty zone', (m) => { (m.parcels as Record<string, unknown>[])[0].zone = ''; }],
        ['a parcel with no zone field', (m) => { delete (m.parcels as Record<string, unknown>[])[0].zone; }],
        ['a parcel with a numeric zone', (m) => { (m.parcels as Record<string, unknown>[])[0].zone = 7; }],
    ];
    it('P-CREWLAYOUT-04: any malformed field refuses the whole model', () => {
        fc.assert(
            fc.property(crewModelArbWith(1), fc.constantFrom(...breakers), (model, [, brk]) => {
                const good = JSON.parse(JSON.stringify(model)) as Record<string, unknown> & { wings: { id: string }[]; parcels: unknown[] };
                if (!good.parcels.length) good.parcels.push({ id: 'P-1', address: { wing: good.wings[0].id, section: 1, deck: 1 }, zone: 'x' });
                expect(parseCrewModel({ model: good })).not.toBeNull();
                const bad = JSON.parse(JSON.stringify(good)) as Record<string, unknown>;
                brk(bad);
                expect(parseCrewModel({ model: bad })).toBeNull();
            }),
            opts,
        );
        fc.assert(fc.property(fc.anything(), (x) => { const m = parseCrewModel(x); expect(m === null || typeof m.grid === 'string').toBe(true); }), opts);
    });

    it('P-CREWLAYOUT-04: a parcel with zone null (a room not yet zoned, crew plan C) is kept, drawn grey, and changes no other cell', () => {
        fc.assert(
            fc.property(crewModelArbWith(1), fc.nat(), (model, pick) => {
                const good = JSON.parse(JSON.stringify(model)) as Record<string, unknown> & { wings: { id: string }[]; parcels: Record<string, unknown>[] };
                if (!good.parcels.length) good.parcels.push({ id: 'P-1', address: { wing: good.wings[0].id, section: 1, deck: 1 }, zone: 'x' });
                const i = pick % good.parcels.length;
                const base = parseCrewModel({ model: good })!;
                const unz = JSON.parse(JSON.stringify(good)) as typeof good;
                unz.parcels[i].zone = null;
                const m = parseCrewModel({ model: unz });
                expect(m).not.toBeNull();
                expect(m!.parcels[i].zone).toBeNull();
                const a = layoutCrew(base), b = layoutCrew(m!);
                expect(b.parcels.map((c) => c.id)).toEqual(a.parcels.map((c) => c.id));
                b.parcels.forEach((c, k) => {
                    if (c.id === unz.parcels[i].id) { expect(c.zone).toBeNull(); expect(c.color).toBe(0x8a98ac); }
                    else expect(c).toEqual(a.parcels[k]);
                });
            }),
            opts,
        );
    });

    it('lays out the published Genesis inside its shells too (regression on the real data)', () => {
        const raw = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../viz-rs/fixtures/genesis.json'), 'utf8'));
        const l = layoutCrew(parseCrewModel(raw)!);
        for (const c of l.parcels) {
            const w = l.wings.find((x) => x.id === c.wing)!;
            const back = wingCoords(w, c.center);
            expect(Math.abs(back.u - (c.u0 + c.u1) / 2)).toBeLessThan(EPS);
            expect(Math.abs(back.across)).toBeLessThan(EPS);
        }
    });
});
