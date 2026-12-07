/**
 * Property tests for the Grid Station View's pure part (grid-model.ts), generated inputs only.
 * P-GRIDMAP-01…07 — verification/PROPERTIES.md. Seed: FC_SEED, else random; printed on every run.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
    applyViewerEvent,
    INITIAL_MAP_STATE,
    parseGridData,
    parseRoomOccupants,
    parseRoomSales,
    parseViewerMessage,
    pauseMessage,
    wingSummary,
    type MapEvent,
    type MapState,
} from '../grid-model';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = 2000;
console.log(`[grid-model properties] seed=${SEED} runs=${RUNS}`);
const opts = { seed: SEED, numRuns: RUNS };

const OWN = 'https://noesiis.com';
const hex40 = fc.stringMatching(/^[0-9a-f]{40}$/);
const gridId = fc.stringMatching(/^[a-z0-9-]{1,12}$/);
const parcelId = fc.stringMatching(/^[A-F]-0[1-9]-d[1-3]$/);
const anyJson = fc.anything();

/** A well-formed viewer message, or any junk at all. */
const viewerMsg = fc.oneof(
    fc.record({ source: fc.constant('noesis-grid-viewer'), type: fc.constant('ready'), grid: gridId, commit: hex40, parcels: fc.array(parcelId, { maxLength: 12 }) }),
    fc.record({ source: fc.constant('noesis-grid-viewer'), type: fc.constant('state'), grid: gridId, commit: hex40, inside: fc.option(parcelId, { nil: null }) }),
    fc.record({ source: fc.constant('noesis-grid-viewer'), type: fc.constant('error'), error: fc.string() }),
    anyJson,
);
const event: fc.Arbitrary<MapEvent> = fc.record({
    origin: fc.oneof(fc.constant(OWN), fc.constant('https://evil.example'), fc.webUrl()),
    fromViewer: fc.boolean(),
    data: viewerMsg,
});

describe('P-GRIDMAP-01: only the embedded viewer, on this origin, with a well-formed message, changes the map', () => {
    it('any event not from the viewer window, or not on this origin, or malformed, leaves the state as it was', () => {
        fc.assert(
            fc.property(fc.array(event, { maxLength: 20 }), event, (prefix, e) => {
                const s = prefix.reduce((st, ev) => applyViewerEvent(st, ev, OWN), INITIAL_MAP_STATE);
                const next = applyViewerEvent(s, e, OWN);
                if (e.origin !== OWN || !e.fromViewer || parseViewerMessage(e.data) === null) expect(next).toBe(s);
            }),
            opts,
        );
    });
});

describe('P-GRIDMAP-02: the parcel shown is none, or one the viewer listed for the same Grid', () => {
    it('after any sequence of events, inside is null or in parcels', () => {
        fc.assert(
            fc.property(fc.array(event, { maxLength: 40 }), events => {
                let s: MapState = INITIAL_MAP_STATE;
                for (const e of events) {
                    s = applyViewerEvent(s, e, OWN);
                    expect(s.inside === null || s.parcels.includes(s.inside)).toBe(true);
                    if (s.grid === null) expect(s.inside).toBeNull();
                }
            }),
            opts,
        );
    });
    it('a state for another Grid than the last ready never changes what is shown', () => {
        fc.assert(
            fc.property(gridId, gridId, hex40, fc.array(parcelId, { minLength: 1 }), (g1, g2, c, ps) => {
                fc.pre(g1 !== g2);
                const ev = (data: unknown): MapEvent => ({ origin: OWN, fromViewer: true, data });
                const s = applyViewerEvent(INITIAL_MAP_STATE, ev({ source: 'noesis-grid-viewer', type: 'ready', grid: g1, commit: c, parcels: ps }), OWN);
                const t = applyViewerEvent(s, ev({ source: 'noesis-grid-viewer', type: 'state', grid: g2, commit: c, inside: ps[0] }), OWN);
                expect(t).toBe(s);
            }),
            opts,
        );
    });
});

// a generated published Grid: wings, parcels (some in unknown wings), interiors (some for unknown parcels)
const published = fc
    .record({
        wings: fc.uniqueArray(fc.constantFrom('A', 'B', 'C', 'D', 'E', 'F'), { maxLength: 6 }),
        parcels: fc.uniqueArray(
            fc.record({
                wing: fc.constantFrom('A', 'B', 'C', 'D', 'E', 'F', 'Z'),
                section: fc.integer({ min: 1, max: 9 }),
                deck: fc.integer({ min: 1, max: 3 }),
                offer: fc.constantFrom(undefined, 'ready_built', 'build_yourself'),
            }),
            { selector: p => `${p.wing}-0${p.section}-d${p.deck}`, maxLength: 60 },
        ),
        built: fc.array(fc.nat(80), { maxLength: 60 }),
        failed: fc.nat(10),
        extra: fc.nat(500),
    })
    .map(r => {
        const parcels = r.parcels.map(p => ({ id: `${p.wing}-0${p.section}-d${p.deck}`, address: { wing: p.wing, section: p.section, deck: p.deck }, zone: 'z', ...(p.offer ? { offer: p.offer } : {}) }));
        return {
            version: 1,
            grid: 'genesis',
            commit: 'a'.repeat(40),
            publishedAt: '2026-11-28T00:00:00.000Z',
            model: {
                wings: r.wings.map(id => ({ id, zone: 'z' })),
                parcels,
                interiors: r.built.map(i => ({ parcel: i < parcels.length ? parcels[i]!.id : `X-${i}`, items: [] })),
            },
            checker: { total: r.failed + r.extra, failed: r.failed },
        };
    });

describe('P-GRIDMAP-03: the wing summary counts each parcel once, in its own wing', () => {
    it('per wing: parcels = those addressed to it; built, ready-built, build-yourself each ≤ parcels; ready + empty ≤ parcels', () => {
        fc.assert(
            fc.property(published, raw => {
                const d = parseGridData(raw);
                expect(d).not.toBeNull();
                const rows = wingSummary(d!.model);
                const known = new Set(d!.model.wings.map(w => w.id));
                const total = rows.reduce((n, w) => n + w.parcels, 0);
                expect(total).toBe(d!.model.parcels.filter(p => known.has(p.address.wing)).length);
                for (const w of rows) {
                    expect(w.built).toBeLessThanOrEqual(w.parcels);
                    expect(w.readyBuilt + w.buildYourself).toBeLessThanOrEqual(w.parcels);
                }
            }),
            opts,
        );
    });
});

describe('P-GRIDMAP-07: a home sold empty is never counted as built', () => {
    it('built = parcels with a crew interior that are not sold empty, so built + build-yourself ≤ parcels', () => {
        fc.assert(
            fc.property(published, raw => {
                const d = parseGridData(raw);
                expect(d).not.toBeNull();
                const withInterior = new Set(d!.model.interiors.map(i => i.parcel));
                for (const w of wingSummary(d!.model)) {
                    const ps = d!.model.parcels.filter(p => p.address.wing === w.id);
                    expect(w.built).toBe(ps.filter(p => withInterior.has(p.id) && p.offer !== 'build_yourself').length);
                    expect(w.built + w.buildYourself).toBeLessThanOrEqual(w.parcels);
                }
            }),
            opts,
        );
    });
    it('Wing D: twelve homes sold empty, each with a reception room, count 0 built', () => {
        const parcels = Array.from({ length: 12 }, (_, i) => ({
            id: `D-${String(i % 6 + 1).padStart(2, '0')}-d${i < 6 ? 1 : 2}`,
            address: { wing: 'D', section: i % 6 + 1, deck: i < 6 ? 1 : 2 },
            zone: 'residential',
            offer: 'build_yourself' as const,
        }));
        const rows = wingSummary({
            wings: [{ id: 'D', zone: 'residential' }],
            parcels,
            interiors: parcels.map(p => ({ parcel: p.id, items: [] })),
        } as unknown as Parameters<typeof wingSummary>[0]);
        expect(rows).toEqual([{ id: 'D', zone: 'residential', parcels: 12, built: 0, readyBuilt: 0, buildYourself: 12 }]);
    });
});

describe('P-GRIDMAP-04: data that is not a well-formed published Grid is refused whole', () => {
    it('any value at all parses to null or to data that passes every check', () => {
        fc.assert(
            fc.property(fc.oneof(anyJson, published, published.map(p => ({ ...p, version: 2 }))), x => {
                const d = parseGridData(x);
                if (d === null) return;
                expect(d.checker.failed).toBeLessThanOrEqual(d.checker.total);
                expect(new Set(d.model.parcels.map(p => p.id)).size).toBe(d.model.parcels.length);
                expect(/^[0-9a-f]{40}$/.test(d.commit)).toBe(true);
            }),
            opts,
        );
    });
    it('one broken parcel, a duplicate id, a wrong version or failed > total makes the whole data null', () => {
        fc.assert(
            fc.property(published, fc.constantFrom('version', 'dup', 'badParcel', 'failed'), (raw, how) => {
                const x = structuredClone(raw) as any;
                if (how === 'version') x.version = 2;
                if (how === 'failed') x.checker.failed = x.checker.total + 1;
                if (how === 'dup') {
                    fc.pre(x.model.parcels.length > 0);
                    x.model.parcels.push(x.model.parcels[0]);
                }
                if (how === 'badParcel') x.model.parcels.push({ id: 'ok-id', address: { wing: 'A', section: -1, deck: 1 }, zone: 'z' });
                expect(parseGridData(x)).toBeNull();
            }),
            opts,
        );
    });
    // Crew plan C: a room the Polis has not zoned is published with zone null and no offer. It is a
    // well-formed room, not a malformed one: the Grid is kept and the room keeps its null zone.
    it('a room with zone null (offer absent or null) is kept with no zone; an empty or non-string zone still refuses', () => {
        fc.assert(
            fc.property(published, fc.nat(), fc.constantFrom('absent', 'null'), fc.constantFrom('', 0, false, [], {}), (raw, pick, offer, badZone) => {
                fc.pre(raw.model.parcels.length > 0);
                const x = structuredClone(raw) as any;
                const i = pick % x.model.parcels.length;
                x.model.parcels[i].zone = null;
                if (offer === 'null') x.model.parcels[i].offer = null; else delete x.model.parcels[i].offer;
                const d = parseGridData(x);
                expect(d).not.toBeNull();
                expect(d!.model.parcels).toHaveLength(x.model.parcels.length);
                expect(d!.model.parcels[i].zone).toBeNull();
                expect(d!.model.parcels[i].offer).toBeUndefined();
                // every other parcel is unchanged by its neighbour having no zone
                const base = parseGridData(raw)!;
                d!.model.parcels.forEach((p, k) => { if (k !== i) expect(p).toEqual(base.model.parcels[k]); });
                const y = structuredClone(x);
                y.model.parcels[i].zone = badZone;
                expect(parseGridData(y)).toBeNull();
                const z = structuredClone(x);
                delete z.model.parcels[i].zone; // absent is still malformed: the crew writes null on purpose
                expect(parseGridData(z)).toBeNull();
            }),
            opts,
        );
    });
});

describe('P-GRIDMAP-05: a room shows "for sale" only when the registry lists its parcel available, not civic, at a positive price', () => {
    const entry = fc.record({
        crew_parcel: fc.option(parcelId, { nil: null }),
        status: fc.constantFrom('available', 'owned', 'gone'),
        price_wei: fc.oneof(fc.nat(2000), fc.constant(-1), fc.constant(1.5)),
        zone_kind: fc.constantFrom('home', 'business', 'civic', null),
    });
    it('any feed parses to null or to statuses that each follow from one feed entry', () => {
        fc.assert(
            fc.property(fc.oneof(fc.record({ parcels: fc.array(entry, { maxLength: 30 }) }), anyJson), feed => {
                const m = parseRoomSales(feed);
                if (m === null) return;
                const ps = (feed as { parcels: { crew_parcel: string | null; status: string; price_wei: number; zone_kind: string | null }[] }).parcels;
                for (const [room, sale] of m) {
                    const es = ps.filter(e => e.crew_parcel === room);
                    expect(es.length).toBe(1); // a room listed twice refuses the whole feed
                    const e = es[0]!;
                    if (sale.kind === 'for_sale') {
                        expect(e.status).toBe('available');
                        expect(e.zone_kind).not.toBe('civic');
                        expect(sale.priceWei).toBe(e.price_wei);
                        expect(sale.priceWei).toBeGreaterThan(0);
                    }
                    if (sale.kind === 'owned') expect(e.status).toBe('owned');
                }
            }),
            opts,
        );
    });
});

describe('pauseMessage', () => {
    it('is the bridge message that stops or restarts the viewer render loop', () => {
        fc.assert(fc.property(fc.boolean(), (p) => { expect(pauseMessage(p)).toEqual({ source: 'noesis-grid-map', type: 'pause', paused: p }); }), opts);
    });
});

describe('P-GRIDMAP-06: a room shows how many are inside exactly as the registry counts its parcel', () => {
    const entry = fc.record({
        crew_parcel: fc.option(parcelId, { nil: null }),
        occupant_count: fc.oneof(fc.nat(40), fc.constant(-1), fc.constant(2.5), fc.constant('3')),
    });
    it('any feed parses to null or to counts that each equal the one entry naming the room', () => {
        fc.assert(
            fc.property(fc.oneof(fc.record({ parcels: fc.array(entry, { maxLength: 30 }) }), anyJson), feed => {
                const m = parseRoomOccupants(feed);
                if (m === null) return;
                const ps = (feed as { parcels: { crew_parcel: string | null; occupant_count: unknown }[] }).parcels;
                for (const [room, n] of m) {
                    const es = ps.filter(e => e.crew_parcel === room);
                    expect(es.length).toBe(1);
                    expect(es[0]!.occupant_count).toBe(n);
                    expect(Number.isInteger(n) && n >= 0).toBe(true);
                }
                // every named room is in the map
                for (const e of ps) if (e.crew_parcel !== null) expect(m.has(e.crew_parcel)).toBe(true);
            }),
            opts,
        );
    });
});
