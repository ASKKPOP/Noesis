/**
 * Generated crew models (the `model` of /grids/data/<grid>.json) for the crew-layout property tests
 * and the parity fixture: empty and many wings, twisted and straight, every deck count, parcels
 * at and outside their wing's sections and decks, two at one address, unknown wings, blocks past
 * the ends of a wing, a missing hub and spine; plant modules (or none, or a malformed plant) with
 * rooms of wing P in and outside their modules and decks.
 */
import fc from 'fast-check';

const ZONES = ['residential', 'business', 'shopping', 'manufacture', 'infrastructure', 'harbor', 'x'];
const WING_IDS = ['A', 'B', 'C', 'wing-2', 'z', '9'];
const d = (min: number, max: number) => fc.double({ min, max, noNaN: true, noDefaultInfinity: true });

const wingArb = (id: string) =>
    fc.record({
        decks: fc.integer({ min: 1, max: 10 }),
        deckHeight: d(0.5, 8),
        extra: d(1, 300),
        theta: d(-720, 720),
        xc: d(-500, 500),
        arcDeg: d(1, 360),
        twist: fc.oneof(fc.constant(0), d(-150, 150)),
        width: d(1, 80),
        sections: fc.integer({ min: 1, max: 30 }),
        zone: fc.constantFrom(...ZONES),
    }).map((w) => ({
        schemaVersion: 1, id, zone: w.zone, theta: w.theta, xc: w.xc,
        floorRadius: w.deckHeight * w.decks + 2 + w.extra,
        arcDeg: w.arcDeg, length: 100, twist: w.twist, width: w.width, decks: w.decks, deckHeight: w.deckHeight, decksOpen: 1, sections: w.sections,
    }));

const plantArb = fc.oneof(
    {
        weight: 4,
        arbitrary: fc.record({
            xc: d(-500, 500), decks: fc.integer({ min: 1, max: 4 }), deckHeight: d(0.5, 8), extra: d(1, 120), length: d(1, 200), width: d(1, 80),
            modules: fc.uniqueArray(fc.record({ section: fc.integer({ min: 1, max: 6 }), angleDeg: d(-360, 360) }), { selector: (m) => m.section, minLength: 1, maxLength: 4 }),
            links: fc.array(d(-0.5, 0.5), { maxLength: 3 }), linkWidth: d(0.5, 6),
        }).map((p) => ({
            schemaVersion: 1, section: 'power_plant', xc: p.xc, floorRadius: p.deckHeight * p.decks + 2 + p.extra, length: p.length, width: p.width,
            decks: p.decks, deckHeight: p.deckHeight, modules: p.modules, links: p.links.map((k) => k * p.length), linkWidth: p.linkWidth,
        })),
    },
    // malformed: no modules, or decks that reach the spine axis — the plant alone is dropped
    { weight: 1, arbitrary: fc.constantFrom({ xc: 0, floorRadius: 10, length: 10, width: 5, decks: 1, deckHeight: 2, modules: [] }, { xc: 0, floorRadius: 5, length: 10, width: 5, decks: 2, deckHeight: 2, modules: [{ section: 1, angleDeg: 0 }] }) },
);

export const crewModelArbWith = (minWings: number) => fc
    .record({
        plant: fc.option(plantArb, { nil: undefined }),
        nWings: fc.integer({ min: minWings, max: 4 }),
        wingSeeds: fc.array(fc.integer({ min: 0, max: 1 << 30 }), { minLength: 4, maxLength: 4 }),
        hub: fc.option(fc.record({ radius: d(1, 40), x0: d(-400, 0), len: d(0, 800), g: d(-50, 50) }), { nil: undefined }),
        sections: fc.option(fc.array(fc.record({ name: fc.constantFrom('radiators', 'power_plant', 'hub', 'operations_ring', 'government_core', 'dock bay'), x0: d(-700, 700), len: d(0, 300) }), { maxLength: 6 }), { nil: undefined }),
    })
    .chain(({ nWings, hub, sections, plant }) =>
        fc.tuple(...WING_IDS.slice(0, nWings).map((id) => wingArb(id))).chain((wings) =>
            fc.record({
                parcels: fc.array(
                    fc.oneof(
                        // mostly a place in an existing wing …
                        { weight: wings.length ? 5 : 0, arbitrary: fc.integer({ min: 0, max: Math.max(0, wings.length - 1) }).chain((k) => {
                            const w = wings[k] ?? { id: 'nowhere', sections: 1, decks: 1 };
                            return fc.record({ wing: fc.constant(w.id), section: fc.integer({ min: 1, max: w.sections }), deck: fc.integer({ min: 1, max: w.decks }) });
                        }) },
                        // … a plant room, in or outside the modules and decks (and with no plant at all)
                        { weight: 4, arbitrary: fc.record({ wing: fc.constant('P'), section: fc.integer({ min: 1, max: 6 }), deck: fc.integer({ min: 1, max: 4 }) }) },
                        { weight: 1, arbitrary: fc.record({ wing: fc.constant('P'), section: fc.integer({ min: 0, max: 7 }), deck: fc.integer({ min: 0, max: 5 }) }) },
                        // … sometimes outside its sections or decks, or in no wing at all
                        { weight: 1, arbitrary: fc.record({ wing: fc.constantFrom(...wings.map((w) => w.id), 'nowhere'), section: fc.integer({ min: 0, max: 32 }), deck: fc.integer({ min: 0, max: 11 }) }) },
                    ).chain((a) => fc.record({ wing: fc.constant(a.wing), section: fc.constant(a.section), deck: fc.constant(a.deck), zone: fc.constantFrom(...ZONES), state: fc.constantFrom('shell', 'starter_built') })),
                    { maxLength: 40 },
                ),
                interiors: fc.array(fc.integer({ min: 0, max: 39 }), { maxLength: 10 }),
                spokes: fc.array(
                    fc.record({ wing: fc.constantFrom('A', 'B'), fx: d(-300, 300), fr: d(0, 40), fa: d(-360, 360), tx: d(-300, 300), tr: d(0, 400), ta: d(-360, 360), width: d(1, 20), collar: fc.option(d(0, 30), { nil: undefined }), elevator: fc.option(fc.boolean(), { nil: undefined }) }),
                    { maxLength: 4 },
                ),
                details: fc.array(
                    fc.record({
                        area: fc.constantFrom(...wings.map((w) => `wing:${w.id}`), 'spine', 'hub', 'wing:nowhere', 'deck', 'plant:1', 'plant:2', 'plant:3', 'plant:01', 'plant:9', 'plant:+1', 'plant:'),
                        parts: fc.array(
                            fc.record({
                                kind: fc.constantFrom('hull_rib', 'plating_band', 'window_row', 'antenna', 'sensor_dish', 'radiator_fin', 'docking_port', 'thruster', 'truss', 'beacon', 'conduit', 'hatch', 'vent_grille', 'edge_light', 'status_light', 'gyro_housing', 'address_plate', 'hull_camera', 'grapple_fixture', 'robot_rail', 'star_tracker', 'laser_link', 'power_coupling', 'manipulator_arm', 'propellant_tank', 'coolant_pump', 'service_bay', 'bay_gallery', 'habitat_block', 'exchange_block', 'city_walk', 'garden_court', 'water_channel', 'unknown_kind'),
                                size: fc.oneof({ weight: 6, arbitrary: fc.tuple(d(-1, 60), d(-1, 50), d(-1, 35)) }, { weight: 1, arbitrary: fc.tuple(d(0, 5), d(0, 5)) }, { weight: 1, arbitrary: fc.tuple(d(150, 400), d(0, 300), d(0.05, 1)) }),
                                lit: fc.option(d(-0.5, 1.5), { nil: undefined }),
                                u: fc.option(d(-1.3, 1.3), { nil: undefined }),
                                across: fc.option(d(-30, 30), { nil: undefined }),
                                face: fc.option(fc.constantFrom('inner', 'outer', 'side', 'roof'), { nil: undefined }),
                                sign: fc.option(fc.constantFrom(-1, 1), { nil: undefined }),
                                x: fc.option(d(-300, 300), { nil: undefined }),
                                angle: fc.option(d(-400, 400), { nil: undefined }),
                                label: fc.option(fc.oneof(fc.string({ maxLength: 24 }), fc.constant('Plate A-03-d1'), fc.constant('Ünïcödé · 区画')), { nil: undefined }),
                                parcel: fc.option(fc.constantFrom('A-01-d1', 'P-02-d3', ''), { nil: undefined }),
                            }, { requiredKeys: ['kind', 'size'] }),
                            { maxLength: 8 },
                        ),
                    }),
                    { maxLength: 4 },
                ),
                blocks: fc.array(
                    fc.record({ wing: fc.constantFrom(...wings.map((w) => w.id), 'nowhere'), u: d(-1.5, 1.5), across: d(-40, 40), face: fc.constantFrom('inner', 'outer'), L: d(0.5, 20), W: d(0.5, 12), H: d(0.5, 9), lit: d(-0.5, 1.5) }),
                    { maxLength: 25 },
                ),
            }).map(({ parcels, interiors, spokes, blocks, details }) => {
                const ps = parcels.map((p, i) => ({ schemaVersion: 1, id: `${p.wing}-${p.section}-d${p.deck}-${i}`, address: { wing: p.wing, section: p.section, deck: p.deck }, zone: p.zone, state: p.state }));
                const exteriors = [...new Set(blocks.map((b) => b.wing))].map((wing) => ({
                    schemaVersion: 1, wing, blocks: blocks.filter((b) => b.wing === wing).map(({ wing: _w, ...b }) => b),
                }));
                return {
                    grid: { schemaVersion: 1, id: 'gen', rotationMinutes: 60 },
                    ...(sections ? { spine: { schemaVersion: 1, length: 0, sections: sections.map((s) => ({ name: s.name, x0: s.x0, x1: s.x0 + s.len })) } } : {}),
                    ...(hub ? { hub: { schemaVersion: 1, radius: hub.radius, x0: hub.x0, x1: hub.x0 + hub.len, gravityGeneratorX: hub.g } } : {}),
                    wings,
                    spokes: spokes.map((s, i) => ({ schemaVersion: 1, id: `${s.wing}-s${i}`, wing: s.wing, u: 0, from: { x: s.fx, radius: s.fr, angleDeg: s.fa }, to: { x: s.tx, radius: s.tr, angleDeg: s.ta }, width: s.width, ...(s.collar === undefined ? {} : { collarLength: s.collar }), ...(s.elevator === undefined ? {} : { elevator: s.elevator }) })),
                    parcels: ps,
                    interiors: [...new Set(interiors)].filter((k) => k < ps.length).map((k) => ({ parcel: ps[k].id, items: [] })),
                    exteriors,
                    ...(plant ? { plant } : {}),
                    details: details.map((f) => ({ schemaVersion: 1, ...f })),
                };
            }),
        ),
    );

export const crewModelArb = crewModelArbWith(0);
