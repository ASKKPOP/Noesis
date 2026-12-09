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

- **Genesis has 127 parcels and 127 definitions**: one for each parcel, 52 homes and 75 others (offices, shops, workshops, the 12 plant rooms in the plant modules and the nine wing F rooms). Wing F's nine rooms had no zone and no definition from 2026-12-07 until the operator reopened them as infrastructure on 2026-12-08 (D-V3-53, D-V3-54): Robot Service Bay, Hull Works Base, Freight Receiving, Data Vault Hall, Compute Halls 1 to 3, Freight Store, and Traffic and Berth Control. A parcel with no zone still gets no definition. Inside, the compute halls and the Data Vault Hall each have a rack service corner (workbench, tool cabinet, test rig) and hot-aisle fans, and every wing F heat exchanger has its coolant pipe (Genesis `7783c5f`, 2026-12-08). Freight Receiving and the Freight Store each hold two storage racks, for held and checked parts and for counted and requested stock (Genesis `6df5458`). Since Genesis `1b0172c` the workshops of wing E and the commons workshop have a coolant drop from each heat exchanger to the loop header, except where a cable tray runs straight over it; homes have none, as pipes are not a residential part. Since Genesis `df74c3d` every fabricator, workbench, robot arm, conveyor, rack, crate, crane column and pipe in the wing E workshops, every kiosk and stock crate in the wing C markets and every wing A compute column has a label saying what it serves, which the crew's search reads. Since Genesis `6328a91` every room's entry door has a label naming the room ("Entry door: Bay Hall"; "Entrance" in the homes). Since Genesis `0c71c0a` the two spares depots each have a storage rack by the front desk for spares set out for collection, so every room holds every part its archetype names; the plant rooms' battery banks and server racks are numbered by row.
- **The definitions are in the station's open file**, under `definitions`, sorted by parcel. They are sent only when there is exactly one valid definition for every parcel that has a zone; otherwise none are sent.
- **1,560 hull parts name their parcel** (Genesis `c7015ea`, 2026-12-08): 254 address plates, 278 status lights, 502 edge lights, 276 vent grilles, 106 hull cameras, 32 hatches, 32 grapple fixtures, 64 plating bands and 16 coolant pumps. On a wing every parcel has an address plate and a status light on both long sides. Each of the 106 rooms on wings A to E has a **hull camera** that names it: the rooms have no openings in the hull, so the camera is the room's view outside. Four control gyros sit on the spine and belong to no parcel.
- **The 12 plant rooms have hull parts of their own** (since 2026-12-07). Each of the four plant modules carries 107 parts, 68 of which name one of its three rooms: an address plate and a status light on both long sides for each room, relief vents, service hatches, grapple fixtures, the debris plating over the deck 1 and deck 3 rooms, and four coolant pumps beside the radiator arrays; two telemetry masts on the outer face carry the module's air, water, coolant and power readings to the hub and name no room, and the inner face has two service rails and two edge lights of its own. Inside, every plant room has three fire suppression units, at least one heat exchanger and a coolant tank by it; and every plant room has a workbench with a tool cabinet and a test rig by it; the two spares depots have a cable tray along the spares bay, outside the crane rails, and a coolant drop over their heat exchanger (Genesis `a625665`, 2026-12-08). The outer face of a module is the hull of its deck 1 room, the inner face (toward the spine) of its deck 3 room; each long side has one band per deck. The 109 parts that name one of wing F's nine rooms name open rooms again since 2026-12-08, and each wing F room has a hull camera of its own.
- **The checker holds the rule** `detail.parcel` on every landing: a part that names a parcel must lie on that parcel's own patch of hull. On a plant module the parcel must be a room of that same module.
- **`frozen` is false on every definition.** The Grid Builder Crew does not yet learn when a parcel is bought, so nothing sets it.
- **The crew's own 3D page shows every hull part only after the next deploy of the guide.** The parts are in the published file. The page in the repository (`docs/grids/index.html`) was regenerated on 2026-12-07 and draws all 5,471 of them; the copy served before that deploy does not know hull cameras, grapple fixtures, robot rails or the plant modules' parts, and leaves those 799 out. The dashboard's outside view places a plant module's parts by the same rule as the crew's page.
- **The 3D station view draws every hull part kind the crew publishes (all 26), from the next dashboard deploy after 2026-12-07.** Star trackers (a baffle tube looking out), laser links (a terminal barrel on a yoke) and power couplings (a plated housing with a socket and two guide pins), the crew's kinds of pass 22, are drawn too, and so are manipulator arms (two booms on a turret with an elbow joint), propellant tanks (a domed tank strapped to two saddles) and coolant pumps (a motor drum and pump casing with two flanged pipes), the kinds of pass 23. Before, it drew 12 and skipped vent grilles, edge lights, status lights, gyro housings, address plates, hull cameras, grapple fixtures and robot rails: 2,044 of the 4,983 parts on the station at `2cd4a80` were not shown. Each kind is drawn as the crew's own viewer draws it; an address plate's marks are made from its label (property P-CREWDETAIL-02). From the same deploy, the view follows the station design (D-V3-50) as the crew's viewer draws it: no windows anywhere. A wing's side is an armour band of panels, a conduit tray and a work-light strip with cyan pips where a parcel is built. Each exterior block is a module with a job, on a dark standoff mount: hab pods (wing A), faceted pods (B), cargo containers (C), banded cylinders (D), an armoured hall with vents and a fan (E), tanks with fins (F). A `window_row` part is drawn as a thermal louvre. Each wing's hull wears its own skin, plated in metres as in the viewer (24 m tiles of 3 m plates): white on wings A, B and D, weathered dark on C, gunmetal on E, light grey on F; a trim tube runs along each long corner and a trim lip rings each spoke collar. An armour body's faces carry panel seams of mixed widths (so nothing reads as storeys), a recessed vent grille on each side whose slats glow with the block's `lit` (the heat of the work behind it), and a cool edge strip under the top cut.
- **Station systems (crew pass 22, 2026-12-07, Genesis `ba3bda2`).** Rooms now carry a **power panel** (the room's circuits from its area's feeder), a **network switch** (the room's data cables to the station network) and an **air monitor** by the entry door: all 128 rooms since 2026-12-08 (D-10-d1 got its switch last, Genesis `ec36861`). Each of the Power Hall's four groups (a power core and its two turbines) has a heat exchanger beside its A turbine since the same land, and a fire-suppression unit since Genesis `54f8396`, which also gave every room of wings A to E a unit at its entrance (clear of the walkway: a 1 m walker reaches every part of each entrance since Genesis `49a32df`) and the Civic Center a second one by its control tower, as the Court and the Treasury have. The 49 offices, markets and plant rooms, the Civic Center, the Archive and the Treasury each have a **data vault** for data sets and model weights. On the hull there are three more part kinds, 23 in all: a **power coupling** at each of the spine's 28 berths and the hub's 12 freight and service craft berths, a **star tracker** by each control gyro, and four **laser links** at the ends of the spine and the hub. The 3D station view draws them (see above).
- **Station work kinds (crew passes 23 and 24, 2026-12-08, Genesis `c4e7138`).** Seven more part kinds, each with a job. In rooms: a **coolant tank** (the reserve of the liquid loop) in every home and workshop, the workshop hall and the Power Hall, 72 in all, beside a heat exchanger where a place was free and on the nearest free wall where not; **tool cabinets** (39) and a **test rig** in the 18 workshops and the workshop hall; a **test rig** in each of the 18 offices; and **pickup lockers** (57), where a sold part, design or data medium waits for its buyer, in offices, markets and the guest hall. On the hull, 26 kinds in all: a **propellant tank** beside every attitude thruster quad (40 on wings A to E, 8 on the spine), a **coolant pump** by each of the spine's 19 radiator rings, and a **cargo arm** at every second spine berth (14). Since pass 27 (Genesis `bc821c9`) wing E has 23 coolant pumps: its outer face is almost fully covered, so four stand on each of its four radiator lines (at the ends and in the two gaps between arrays) and seven by workshop radiator banks; workshops E-04 and E-05 still have none, for want of a free patch. The hub has a propellant tank for each pair of neighbouring trim quads and one for its fore quad (7), and is at 799 of the 800 parts a detail file may hold, so its radiators have no pump. The 3D station view draws all these kinds (see above).
- **Rooms follow their type's design (crew passes 39 to 44, 2026-12-08/09, Genesis `5381a8e`, `e65815f`, `ed6ede7`, `47bbbf4`, `98cc3a4`, `64ee80b`).** Each of the 61 types has an interior design in the space-definitions report: what its purpose needs, and the part that meets each need and where it stands. Rooms were compared with their type's design and given the parts it names that they lacked, where they stand in the design: **control consoles** in 31 rooms (a place terminal in the members' suites, a lesson console beside the lecture screen, a plan release console in the design studios, match consoles on the exchange floors, proof and bay-stop consoles in the fabrication bays, keepers' consoles in the plant rooms and the Power Hall); in homes, **memory stacks and cabinets, deed-journal stands, a mailbox, contract and drafting desks, a code bench, work status racks, crates and strip cranes** (28 parts in 15 homes); in markets and workshops, **overhead cranes** (8), **belts** (3), **banner and board masts** (2) and a tagged crate; a **hiring counter** at the near end of the Work Card Hall, a **sheet arm** at the first cutting table of the seals fit-out, and a working **heat fan** on the control centre's right wall; and **guard rails** where the design draws a line a visitor does not cross: across the data halls behind the booking desk and across the depots and the Prices Desk, each with a **staff door** as its one way through (the depots also leave an opening where the crane sets loads down), and on three sides of a marked **test pad** in the repair arcades. Where the design asks for glass, a frosted **glass partition**: chest high between neighbouring stall cells in the stall markets, so offers stay apart and the row stays in view; full height across the coating booth's front, with a gap for each line and a shut booth door, so the mist stays in and the work stays in plain view. The control centre's **public rail** keeps visitors at the front desk and holds the keepers' shut door at its right end. Not built, each for a reason: the designs' **rings of light in the deck** (15 rooms), because the style rule allows a floor light ring only as a compute column's glow; parts outside the chamber of wing A's deck-1 homes, which have no walkway there (those parts stand in the chamber instead); wing D's deck-1 homes, kept to their base items by D-NH-16; a belt in `E-03-d1`, a full room. Every part leaves each room's 1 m and 0.6 m walkways as they were.
- **Pass 45 (2026-12-08, Genesis `9cc2d16`).** Guard rails and four design parts were added in 13 more rooms (seven homes, two market floors, four thin Wing D homes). In 19 rooms the rail was not built, because the thing it joins (a raised deck, a counter across the way in, stage boards, a story ring) is not in the room or stands inside the private chamber; those rooms differ from their design in layout, not by one part.
- **Pass 48 (2026-12-08, Genesis `3b132d4`): homes rebuilt to their design.** On the operator's word, 17 of those homes were rebuilt so their layout follows their type's design: five counting rooms, four archive dens, two scholar studies, the lore circle, two civic parlours and three ateliers. Parts moved inside these rooms, and 35 wall parts the designs do not have (closed reception boxes, inner doors, corridor panels) were removed; nothing else was lost, and the round wall, the compute column, the entry door and the wall services stayed as they were. The four observatory pods wait for a raised-deck part kind.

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
