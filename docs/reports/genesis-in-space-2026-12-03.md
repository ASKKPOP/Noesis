# Genesis is in space: no Earth buildings, outside or inside — 2026-12-03

This is a five-agent analysis of the operator's references. Counts are from current Genesis (`cbab300`).

**In one line:** four things make Genesis read as an Earth city:

1. It draws every exterior block as an office building, with window bands and a roof.
2. The hull and the rooms carry windows by rule.
3. Its rooms are furnished like offices, shops and cafés.
4. The canon still says "a city of buildings with roofs toward the centre".

The fix is a space-module grammar: one block grid, armour and visible machinery, airlocks instead of doors, and light strips instead of windows. Every module has a job. The work lands in five phases, starting today with a redraw that touches no data.

| Measure | Now |
|---|---|
| Exterior blocks drawn as "clad buildings" (window band per floor, parapet roof, plinth, upper tier) | 2,291 |
| Window rows on the hull | 744 of 3,156 hull parts (24%), plus a lit window band on every wing side |
| Interior parts of Earth-reading kinds | ~66% of 20,729 |
| Canon places saying "city / buildings / roofs" | 5 |
| Canon places saying "serviced apartment" | 10 |

> **A correction I owe you.** My four furnishing rounds today added 1,356 parts that are exactly this Earth office-and-shop look: desk pods, office chairs, meeting tables, café tables and shop stalls. The redraw turns desks into console stations and chairs into jump seats. The café tables get an itemised clean-up later.

## 1. What the references say

The references are:
- the operator's images: a build plate floating in space, a stacked modular tower, and a space-building block-kit sheet;
- the earlier ship and interior references;
- the linked "space cyber build" image search. Almost every result is Space Engineers: block-built stations on a spine, hangars with machines in rows, conveyor pipes, catwalks and landing pads.

These are style references only. Genesis gets its own original kit: no copied blocks, names, textures or logos.

```mermaid
flowchart LR
  E[Earth building: plinth, storeys of windows, front door, roof, chimney] -->|replace| S[Space module: clamp feet, armour + chamfers, lit grilles, airlock hatch, equipment top, radiator]
```

| Earth cue | Space-module replacement |
|---|---|
| Rows of windows, storey bands | Sealed armour, lit vent grilles; occupancy shown as heat glow and a cyan hatch ring |
| Roof, parapet, rooftop units | An equipment top with a job (radiator, dish, antenna, fan housing, docking collar) or a 45° armour cap |
| Plinth on a "ground" | Clamp feet, struts, and a conduit stub into the hull. Every face is detailed (there is no ground side) |
| Streets between buildings | Catwalks, handrails, cargo rails and conduit trays; modules cluster on service trunks (at most ~55% of a face) |
| Front door, porch | Airlock hatch with a frame and status ring |
| **Chimney** | **None, ever.** Nothing burns in a sealed station, and there is no air outside to carry smoke. Heat leaves only by radiation, through radiator panels (D-V3-47) |
| Checkerboard plaza | One-tone deck plate with seams, access panels and a painted bay code ("A1") |
| Warm window glow | Cool white work lights, cyan status lights, red beacons |
| Rounded corners | 45° chamfers; curves only on tanks, collars and fan rings |
| Interior window | Wall screen fed by a hull camera |

## 2. What reads as Earth today (ranked)

| # | Cue | Where | Size | Fix type |
|---|---|---|---:|---|
| 1 | Every exterior block drawn as a building: window band per 3.5 m floor, parapet, setback tier, plinth, roof plant with no function | builder `scene.js:401-547` | 2,291 | renderer |
| 2 | Window rows on the hull, and a lit window texture on every wing side | `detail.ts:13`, `scene.js:116-136, 592-596` | 744 | renderer now; model change to retire |
| 3 | Blocks laid out like terraced houses, ~13×6 m with 1–2 m "streets", covering 74–79% of each face | `exterior/*.json` | 2,291 | model |
| 4 | A window is required in every home and office; 151 of 280 look into the next room | `catalog.ts:95-96` | 280 | renderer + checker |
| 5 | Offices: 6,651 upholstered chairs, 1,833 desks in rows, 555 frosted partitions, 216 boardroom tables | `scene.js:951-981` | ~9,250 | renderer re-skin |
| 6 | Shops and cafés: food, tea, coffee, bakery, "Kitchen shelf", toys; open shelves and shop counters | wing C labels | ~350 labels | renderer + relabel |
| 7 | Hotel lobbies ("Front desk", "Reception"), and homes called "serviced apartments" | `reception.ts`, D-NH-16 | 136 + 213 | renderer + canon |
| 8 | Office ceiling: coffered panels, grid lights, "chandeliers"; the top 1.35 m of every deck is empty | `scene.js:829-849, 1325-1356` | 1,966 lights | renderer |
| 9 | Canon: "a city inside its rings: streets and buildings… roofs toward the centre" | D-V3-44, `SKILL.md:44-51, 74`, README, wiki | 5 places | canon |
| 10 | Other team: the district view draws a home with a pyramid roof and a workshop with a chimney; the Bevy view puts a skylight on every block | `district-scene.ts:60-94`, viz-rs | all | first Mac |
| 11 | The Grid catalog lists kitchen, bathroom, bed, sofa, hearth, curtain and aquarium | `genesis-catalog.ts:164-178` | — | first Mac + canon |

Interior parts of Earth-reading kinds:

| Kind | Parts |
|---|---:|
| seat | 6,651 |
| light | 1,966 |
| work_desk | 1,833 |
| counter | 848 |
| shelf | 748 |
| partition | 555 |
| window | 280 |
| kiosk | 240 |
| door | 239 (already drawn as hatches) |
| meeting_table | 216 |
| reception_desk | 136 |

## 3. Grammar: outside

**Grid**
- Along the wing, one unit is 430/168 = 2.56 m, so sections are exactly 14, 21 or 42 units long.
- Across, one unit is 2.5 m (16 units over the 40 m width).
- Outward, steps are 1.5 m (three per 4.5 m deck).

**Shapes**
- Edges are 45° chamfers.
- The slope family is cube, 1:1 slope, 1:2 slope, corner and inverted corner.

**Mounting and faces**
- Modules stand on clamp feet; there are no plinths.
- Tops end in equipment; there are no roofs.
- Every face is equally detailed.

**Surface and light**
- No glass outside.
- Light comes from edge strips, lit grilles, white floodlights and red beacons.
- No storey-pitch bands.
- Bay and parcel codes are painted in white; a home shows only its code.
- Hazard edges are white and black. No safety yellow and no status green; cyan replaces green.

## 4. Grammar: inside

**A room is a pressure compartment**
- End walls are bulkheads, and the entrance is a pressure hatch.
- Airlocks are used only where a room meets vacuum.
- An emergency locker stands by every hatch, plus one per ~600 m².

**Gravity and the deck**
- The floor faces the outer hull.
- The deck should curve. Today rooms are flat boxes whose ends stick out up to 6.4 m in wing F.

**Using the space**
- An overhead service band (3.2–4.35 m) carries trays, ducts, fire suppression, crane rails and light strips.
- Floors are plates with grated trenches.
- Goods sit in latched lockers, never on open shelves.
- Workstations are built into the walls.

**Seats and light**
- No upholstery. Visitors get hard-shell jump seats; a Nous works through consoles.
- No windows, ceiling-grid lights or chandeliers.

## 5. Module kit (original)

**Outside**
- **Armour skin**: drawn from the shell mix, no records needed.
- **Body radiator**: a home's face with no window. A 42 kW home needs about 87 m², which is 27% of its side band.
- **Airlock door**, **address plate**, **view sensor**, **spotlight**, **control panel**, **EVA rail**.
- **Coolant node**, **service trunk**, **catwalk** with handrails, **cargo rail**.
- **Shield tanks**, **keel truss**, **container stack**, **loading gantry**, **refinery** and **assembler** (wing E), **gyro housing**.
- **Left out** (no job here): solar panels, windows, weapons, drills, landing gear, cockpits, exterior stairs.

**Inside**
- Every kind id is kept, so the 20,729 landed parts stay valid; only how each is drawn and named changes:

| Kind | Becomes |
|---|---|
| chair | jump seat |
| desk | console station |
| meeting table | plot table |
| partition | bulkhead panel |
| counter | transfer counter |
| shelf | stock lockers |
| kiosk | listing terminal |
| window | hull-camera screen |
| reception desk | entry console |
| light | linear strip |
| wall rib | structural frame |

- New kinds, which need the first Mac's ok: safety locker, frame column, overhead service run, conveyor, gantry crane, guard rail, floor marking, cargo container, fan housing. Together they draw under 1 MW.

| Zone | Outside | Inside |
|---|---|---|
| Homes (A, D) | Armour, body radiator, airlock, painted code | Habitat module: an entry lock, a pressure-drum core with the compute column, a mind ring (memory vault, study consoles, sensor screen), and a Development Bay (≥40%). No bed, sofa, kitchen, bath or restroom |
| Business (B) | Antennas, dishes, equipment bays | Operations decks: consoles facing a status wall, plot tables, bulkhead bays |
| Shopping (C) | Cargo pods, berth cradle, floodlights | Trade bays: transfer counters, dispenser walls, listing terminals, cargo hand-off. Goods are what minds trade; no cafés |
| Manufacture (E) | Refinery, assembler, loading gantry, tanks, radiators | Fabrication bays: gantry cranes, conveyors, guard rails, extraction fans |
| Infrastructure (F) | Tanks, air handlers, radiators, louvres | Plant (as now), plus rails, markings, fans and more overhead pipe |

## 6. Plan

| Phase | What | Data touched | Gate |
|---|---|---|---|
| 1. Redraw now | Builder viewer: exterior blocks become armour modules with no windows, roofs or plinths; window rows become louvres; interior kinds are re-skinned; ceilings become a service band; no checkerboards, yellow or green. The report demo follows the same rules | None | Me, now |
| 2. Checker | A window is no longer required. Add a "no new window" rule, and ban Earth-goods words on new labels | None | Me, triple-verified |
| 3. Canon | **D-V3-50**: "Nothing in a Grid is an Earth building: a Grid is a station in orbit, built of space modules." Amend D-V3-44, D-V3-46, D-V3-48, D-NH-16, the skill, the README and the wiki | Docs | Your yes |
| 4. Model | `modules/<wing>.json` on the grid, replacing the exterior blocks; retire `window_row`; add the new interior kinds | Public file shape | First Mac's ok |
| 5. Crew rebuild | Exterior re-planned as modules; itemised relabels (~350 food and café labels); itemised thinning of café clusters and surplus chairs; append passes | Landed parts, itemised | Me + your ok for removals |
| Other team | District view: houses and chimneys become module bays. Bevy: no skylight. Grid catalog: drop kitchen and bathroom | Their code | First Mac |

## 7. Decisions needed (recommendation in italics)

1. **Record D-V3-50?** *Yes.*
2. **Windows:** none anywhere. Rooms that exist to look out get a hull-camera screen. *Yes, screens only.*
3. **Corners:** a 45° chamfer instead of the 0.9 m rounding from 2026-11-30? *Chamfer.*
4. **Exterior migration:**
   - (a) give the 2,291 blocks module kinds where they stand; or
   - (b) the crew re-plans each wing around service trunks at ~55% coverage.

   *(b), wing by wing, after phase 1.*
5. **Gravity:** keep the declared 1 g gravity generator, or switch to true spin (one turn per ~30 s)? *Keep the generator for now.*
6. **Do Nous have bodies?** If not, seats are only for visiting humans, and the 3,000+ office chairs get thinned. *No bodies; visitor jump seats only.*
7. **Home furniture:** also drop bed, sofa, hearth, curtain, aquarium, rug and mirror, and ask the first Mac to retire kitchen and bathroom from the Grid catalog? *Yes.*
8. **Wing C goods:** replace food, tea, garden and clothing with what minds trade? *Yes.*
9. **Curved decks?** *Yes.*
10. **Words:**
    - building → module (outside) or room/hall (inside);
    - house or serviced apartment → hab module;
    - roof → none;
    - window → screen or sensor.

    "Home" stays as the social word; "city" stays only as a political word. *Yes.*
11. **Ownership outside:**
    - wing services (trunks, tanks, radiators) → the Polis;
    - its own airlock, plate and radiator panel → the parcel.

    *Yes.*

## 8. Method

Five agents worked in parallel:
1. References: opened and cropped the images and wrote design rules.
2. Code audit: builder, model, report demo and the other team's views, with file and line.
3. Canon: wiki, decisions, the space-viz skill and the README.
4. Module kit: a grid fitted to the real geometry, with sizes and energy.
5. Interiors: all 20,729 parts counted, and a space-native grammar.

I also opened the operator's search link and studied the station, hangar and base results. Counts were rechecked against `cbab300`.

Where the agents differed, I chose:
- a 1.5 m outward step, so three steps make one deck;
- white and black hazard stripes;
- cyan status lights.
