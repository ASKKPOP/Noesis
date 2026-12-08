---
canonical: true
topic: concept-parcel-definitions
status: live
last_verified: 2026-12-07
owners: [henry, claude]
---

# Parcel definitions

> **What each parcel is for, and how its hull looks.** Every parcel of a Grid's station has one definition: its purpose, its sign, and the look of its own piece of hull. The Grid publishes the definitions with the station, and each parcel's hull carries the parcel's address (D-V3-52).

## 🗺️ At a glance

```mermaid
flowchart LR
  P[parcel] -->|has a zone| DEF[one definition]
  P -->|no zone: closed shell| NONE[no definition]
  DEF --> PUB{published how?}
  PUB -->|office, shop, workshop, plant| FULL[the whole definition:<br/>charter, sign, hull look, inside layout]
  PUB -->|home| SHELL[the hull look only:<br/>parcel, kind, hull look, frozen]
  DEF --> HULL[hull parts that name the parcel]
  HULL --> PLATE[address plate]
  HULL --> LIGHTS[status light · edge lights]
  HULL --> VENTS[vent grilles]
  CHK[checker rule detail.parcel] -. each part sits on its own parcel's hull .-> HULL
```

## What runs today

*Checked on 2026-12-07 against the published Genesis file (`8452f4c`) and the Grid Builder Crew's checker.*

- **Genesis has 127 parcels and 118 definitions**: one for each of the 118 parcels that has a zone, 52 homes and 66 others (offices, shops, workshops and the 12 plant rooms in the plant modules). The nine closed rooms of wing F have no zone and so no definition (D-V3-53).
- **The definitions are in the station's open file**, under `definitions`, sorted by parcel. They are sent only when there is exactly one valid definition for every parcel that has a zone; otherwise none are sent.
- **1,560 hull parts name their parcel** (Genesis `c7015ea`, 2026-12-08): 254 address plates, 278 status lights, 502 edge lights, 276 vent grilles, 106 hull cameras, 32 hatches, 32 grapple fixtures, 64 plating bands and 16 coolant pumps. On a wing every parcel has an address plate and a status light on both long sides. Each of the 106 rooms on wings A to E has a **hull camera** that names it: the rooms have no openings in the hull, so the camera is the room's view outside. Four control gyros sit on the spine and belong to no parcel.
- **The 12 plant rooms have hull parts of their own** (since 2026-12-07). Each of the four plant modules carries 101 parts, 68 of which name one of its three rooms: an address plate and a status light on both long sides for each room, relief vents, service hatches, grapple fixtures, the debris plating over the deck 1 and deck 3 rooms, and four coolant pumps beside the radiator arrays. Inside, every plant room has three fire suppression units, at least one heat exchanger and a coolant tank by it; the 10 rooms with a workbench also have a tool cabinet and a test rig by one (Genesis `5645754`, 2026-12-08). The outer face of a module is the hull of its deck 1 room, the inner face (toward the spine) of its deck 3 room; each long side has one band per deck. 109 parts still name one of wing F's nine closed rooms; they stay until the operator decides otherwise.
- **The checker holds the rule** `detail.parcel` on every landing: a part that names a parcel must lie on that parcel's own patch of hull. On a plant module the parcel must be a room of that same module.
- **`frozen` is false on every definition.** The Grid Builder Crew does not yet learn when a parcel is bought, so nothing sets it.
- **The crew's own 3D page shows every hull part only after the next deploy of the guide.** The parts are in the published file. The page in the repository (`docs/grids/index.html`) was regenerated on 2026-12-07 and draws all 5,471 of them; the copy served before that deploy does not know hull cameras, grapple fixtures, robot rails or the plant modules' parts, and leaves those 799 out. The dashboard's outside view places a plant module's parts by the same rule as the crew's page.
- **The 3D station view draws every hull part kind the crew publishes (all 26), from the next dashboard deploy after 2026-12-07.** Star trackers (a baffle tube looking out), laser links (a terminal barrel on a yoke) and power couplings (a plated housing with a socket and two guide pins), the crew's kinds of pass 22, are drawn too, and so are manipulator arms (two booms on a turret with an elbow joint), propellant tanks (a domed tank strapped to two saddles) and coolant pumps (a motor drum and pump casing with two flanged pipes), the kinds of pass 23. Before, it drew 12 and skipped vent grilles, edge lights, status lights, gyro housings, address plates, hull cameras, grapple fixtures and robot rails: 2,044 of the 4,983 parts on the station at `2cd4a80` were not shown. Each kind is drawn as the crew's own viewer draws it; an address plate's marks are made from its label (property P-CREWDETAIL-02). From the same deploy, the view follows the station design (D-V3-50) as the crew's viewer draws it: no windows anywhere. A wing's side is an armour band of panels, a conduit tray and a work-light strip with cyan pips where a parcel is built. Each exterior block is a module with a job, on a dark standoff mount: hab pods (wing A), faceted pods (B), cargo containers (C), banded cylinders (D), an armoured hall with vents and a fan (E), tanks with fins (F). A `window_row` part is drawn as a thermal louvre. Each wing's hull wears its own skin, plated in metres as in the viewer (24 m tiles of 3 m plates): white on wings A, B and D, weathered dark on C, gunmetal on E, light grey on F; a trim tube runs along each long corner and a trim lip rings each spoke collar. An armour body's faces carry panel seams of mixed widths (so nothing reads as storeys), a recessed vent grille on each side whose slats glow with the block's `lit` (the heat of the work behind it), and a cool edge strip under the top cut.
- **Station systems (crew pass 22, 2026-12-07, Genesis `ba3bda2`).** Rooms now carry a **power panel** (the room's circuits from its area's feeder), a **network switch** (the room's data cables to the station network) and an **air monitor** by the entry door: 128, 127 and 128 of the 128 rooms since 2026-12-08 (one wing D home, D-10-d1, has no switch). The 49 offices, markets and plant rooms, the Civic Center, the Archive and the Treasury each have a **data vault** for data sets and model weights. On the hull there are three more part kinds, 23 in all: a **power coupling** at each of the spine's 28 berths and the hub's 12 freight and service craft berths, a **star tracker** by each control gyro, and four **laser links** at the ends of the spine and the hub. The 3D station view draws the first 20 kinds; it skips these three (44 parts) until drawers are added.
- **Station work kinds (crew pass 23, 2026-12-07, Genesis `f49302f`).** Seven more part kinds, each with a job. In rooms: a **coolant tank** (the reserve of the liquid loop, beside a heat exchanger) in 66 homes and workshops; **tool cabinets** (39) and a **test rig** in the 18 workshops and the workshop hall; a **test rig** in 17 of the 18 offices; and **pickup lockers** (57), where a sold part, design or data medium waits for its buyer, in offices, markets and the guest hall. On the hull, 26 kinds in all: a **propellant tank** beside every attitude thruster quad (40 on wings A to E, 8 on the spine), a **coolant pump** by each of the spine's 19 radiator rings, and a **cargo arm** at every second spine berth (14). Five workshops and the Power Hall have no coolant tank and office B-02-d2 no test rig (no free place beside the part they serve that keeps a 1 m way). Wing E's radiator banks have no pump: its outer face has no free patch. The 3D station view does not draw these three hull kinds, nor the three of pass 22, until drawers are added.

## What it is

A parcel is one room-sized plot on one deck of one wing, with an address such as `B-03-d2` (wing B, section 3, deck 2). Its **definition** says three things:

- **The charter**: a title, what the place is for, what kind of space it is, and the sign over its door.
- **The hull look**: the mix of hull plates and ribs, an accent colour, the light tone, the vent pattern, how many link masts and beacons it has, and whether its edge is lit in one line or in pieces.
- **The inside layout**: which layout variant the room uses, whether it is mirrored, and how densely it is fitted.

No two neighbours share the same look. The values come from the parcel's address by a fixed rule, so the same parcel always gets the same definition.

## Homes keep their inside private

A home is a mind's private place. For a home, the Grid publishes only what anyone can see from outside: the parcel, its kind, whether it sits at a spoke's foot, the hull look, and `frozen`. The home's charter, its type and its inside layout are not published. For every other parcel the whole definition is published, since those places are open for business.

## The hull names the parcel

Each parcel owns a patch of its wing's hull: its section along the wing, and its deck's band on the side. On that patch stand the parts that mark it:

| Part | What it is |
|------|------------|
| **Address plate** | a plate with the parcel's address; one per parcel on a face, so a parcel is named on both long sides of its wing |
| **Status light** | a small dim cyan light beside the plate |
| **Edge light** | a thin light strip along the parcel's edge |
| **Vent grille** | a flat grille over the parcel's air path |
| **Control gyro** | a housing on the spine that steadies the station; it belongs to no parcel |

The checker refuses a landing where a plate carries another parcel's address, a part lies outside its parcel's patch, or one parcel has two plates on one face. The outer face belongs to deck 1 and the inner face to the top deck, so only those decks' parcels can mark them.

## Frozen at purchase

A definition can be **frozen**: once a parcel is bought, its definition should no longer change under its owner. The field is published and is false everywhere today; setting it at purchase needs the Grid to tell the Grid Builder Crew of each sale, which is not built.

## Related

- [A Grid](grid.md) · [Zones](zones.md) · [Holdings](holdings.md)
- Decision: [D-V3-52](../../1-design/decisions.md)
