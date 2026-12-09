# Genesis exteriors by wing: references, parts and purpose (operator, 2026-12-04)

Operator: "exterior style and design change looks like attached images (it's not earth house or building)", "deep
analysis each part again". Twelve references were given. They are style only: we copy no ship, no logo and no
lettering. Each wing gets its own exterior. Every part named here has a job; nothing is drawn as decoration.

## What the references show, part by part

| Ref | What it is | Parts seen | What each part is for |
|---|---|---|---|
| 1 | Hull skin close-up | white square plates; recessed dark channels round each plate; hex hardpoints; slat vent groups; clamps at plate corners | plates = pressure hull and impact armour; channels = conduit runs and plate seams; hardpoints = where equipment bolts on; slat vents = heat out |
| 2 | Ring station from above | rim of modules of mixed heights; spokes; masts at even spacing; dense surface detail | modules = rooms; spokes = transit and cable runs to the hub; masts = links |
| 3 | Armoured pods on rings | white rounded armour shells; glowing edge lines; dark truss and machinery between pods; ring rails | shells = armoured rooms; edge lines = position lights; truss = structure that carries services between pods |
| 4 | Torus and spine | white torus with truss rim; spokes; bundled white tanks; solar arrays; drive at the stern | tanks = stores of gas and fluid; arrays = power; truss = carries loads |
| 5 | Pressurised cylinders | cylinder modules in truss collars; walkway truss alongside | cylinders = pressurised volumes; collars = structure |
| 6 to 9 | Container freighter | spine with stacked cargo containers in many colours; weathered hull; red marker lights; radial fan radiators at one end; robot arms on deck | containers = goods held for trade; colours = who owns which load; arms = loading; fans = heat out; red lights = position |
| 10 | Dark armoured freighter | dark hull; colour-coded cargo blocks (orange, teal, cream) in rows down a spine | colour code = kind of goods, readable at a glance |
| 11 | Bulky cargo freighter, labelled | armoured hull; sensor arrays; antenna cluster; magnetic clamps; docking port; engineering section; heavy thrusters | each label is a job: clamps hold loads, the port docks craft, the engineering section makes power and heat |
| 12 | Grey station close-up | cylinder modules with coloured bands; red valve wheels; truss bridges; number plates ("03"); ribbed rings | bands = which line a module belongs to; valves = shut-offs for fluid lines; plates = the module's number |

Not taken from the references: windows and glass gardens (ref 5; Genesis has no windows and grows nothing),
brand marks and ship names (refs 1, 6 to 9), safety yellow (ref 11) and status green (ref 12's band). Lights stay in
the parcel's accent, dim cyan, warm white, and red for position lights.

## 2026-12-08: three forms and many finishes per wing (D-V3-55)

The operator looked at the built view and said two things: the surface is one grey-white tone and needs various
colours and textures, and the wing modules, most of all wing E's box halls with a lit grille on each wall, look like
Earth houses. Two more references came with it (a ring station segment of drums, tanks and armour; deck plans of ring
sectors with round hubs and tank rows), style only.

What changed in the drawing (the model did not):

| Wing | Forms (one per block, by the block's hash) | Hull finishes | Deck: plating and second finish |
|------|---------------------------------------------|---------------|----------------------------------|
| A | hab capsule with stepped caps and ribs; twin pods on a node; stepped drums | white, ivory, slate, titanium | white, slate |
| B | faceted pod with light belts; stepped drums; faceted hull with a dorsal turret | titanium, white, carbon, slate, gold foil | titanium, gold foil |
| C | stacked containers; silos; containers under a gantry | cargo colours (this wing only) | weathered dark, oxide |
| D | banded cylinders; stepped drums; twin faceted pods | ivory, oxide, white, slate, titanium | slate, ivory |
| E | foundry hull with furnace mouths and fins; manifold with heat stacks; press hull with side tanks | gunmetal, steel, oxide, titanium | gunmetal, copper |
| F | tanks and fins; tank farm; heat exchanger | white, gold foil, teal, light grey, copper | light grey, teal |

Every part still lies inside its block. Lights are thin: a belt on a capsule or drum, a heat strip on a workshop. The
lines below that say "white cylinder" (wing A) and "armoured blocks" (wing E) describe the first design; the table
above is what is drawn now.

## 2026-12-09: attached blocks, no cylindrical shape (D-V3-57)

Operator: "Do not use cylindrical shape, instead use attached type shape", with one reference (a ring station whose
hull is a crust of joined blocks of many heights, over a planet; style only). Then, of a screenshot of the built wing
modules (drums, capsules and banded cylinders standing apart on their mounts): "for this". Then, of a wing's smooth
shell with its round edge rails, circled: "also this part".

What the reference shows: no round volume anywhere on the ring; blocks of different footprints and heights that share
walls; light plating with dark recessed channels between and across blocks; small lights only.

What changed in the drawing (the model did not):

| Wing | Forms (one per block, by the block's hash), boxes only |
|------|----------------------------------------------------------|
| A | a cluster of hab blocks; terraces; segments wall to wall with a ridge |
| B | a finer, lower armour cluster; segments with a ridge; terraces |
| C | stacked containers; crate bays; containers under a gantry |
| D | banded segments; a fine cluster; terraces |
| E | a foundry hull with furnace housings and fins; a manifold slab with square heat stacks; a press hull with side tank blocks |
| F | two tank blocks and radiator fins; a tank farm of tank blocks; a heat exchanger |

- A cluster cuts the block's footprint into up to 8 or 16 cells that share walls; each cell is a box of its own
  height, some with a smaller box set flush into a corner of its top; one thin light on the highest top.
- The wing's shell: both faces and both long sides are clad in blocks wall to wall (`hullCells`): bands across, cells
  3 to 9 m along, up to 0.5 m off a face and 1.6 m off a side. Tones: the wing's plating, a darker plate, a lighter
  plate, its second finish, a dark recess (a conduit channel, the lowest).
- The round trim rail along each long corner of a wing is removed.
- A built parcel shows a thin work light through the side blocks (the side band under them carried it before).
- Not changed: spine, hub, spokes, operations ring, government core. The finishes of D-V3-55 stay.

Properties (drawing, class C; tests on generated inputs in both viewers): P-VIEW-04 every form part is a box and
stands on the mount line or on another part it touches; P-VIEW-05 the hull cells cover their surface with no gap and
no overlap. The lines above this section that name capsules, pods, drums, silos and cylinders describe the 2026-12-08
design; this table is what is drawn now.

## 2026-12-09: the image's colours, no white and no light grey (D-V3-58)

Operator, with the same reference image: "all surface color / base color do not use white or light gray all of them,
use attached image color". The reference in sunlight reads as warm sand plates, taupe and umber in half shade,
charcoal and soot in the recesses, and small rust and red marks.

| Tone | sRGB | Used for |
|------|------|----------|
| sunlit sand | `#c9c3b6` | radiators, core decks, lightest plating (wing A), detail "white" finish |
| sand | `#b0aa9d` | spine and hub hull, spokes, plant modules, detail plates, wing F plating |
| taupe | `#8a877c` | wing D plating, outer deck, craft |
| umber | `#605f57` | dark hull, wing A second finish |
| charcoal | `#363732` | wing E plating, armour |
| soot | `#1f1e1c` | recessed channels, carbon parts |
| rust | `#a8502c` | second finish of wings B and E, foil, bands |
| oxide red | `#8c4033` | wing C second finish, oxide parts |

The finish names of D-V3-55 are kept in the code; their tones are now from this table. Cargo colours (wing C only) are
rust, burnt orange, oxide red, sand, taupe, umber and soot. Lights are unchanged. Rooms inside are unchanged. The lines
above that name white, ivory, light grey, slate, teal and gold describe the 2026-12-08 finishes.

## Each wing: purpose, then what its outside needs, then the design

**Wing A · residential (36 homes): hab wing.** Purpose: private homes of single Nous. The outside must show
pressurised, private volumes and nothing to trade.
- Hull skin of white plates with recessed channels and hex hardpoints (ref 1): the pressure hull and its conduits.
- One hab pod per home: a white cylinder lying along the wing, with a band in the parcel's accent and its number
  plate (ref 12, ref 5 without glass): the home's pressurised volume.
- One small link mast per home: the home's own link.

**Wing B · business (24 offices): armoured pods.** Purpose: firms working for Groups. The outside must show
separate, secure offices joined by services.
- White rounded armour shells, one or two per parcel, edges lit in the accent (ref 3): each shell is an office suite.
- Dark truss and service boxes between the shells (ref 3): power and data between suites.
- Sensor dish and antenna cluster (ref 11): a firm's links.

**Wing C · shopping (24 shops): cargo wing.** Purpose: trade in AI goods. The outside must show goods coming in,
held and going out.
- A spine down the parcel with cargo containers stacked in rows (refs 6 to 10): goods held for trade.
- Container colours by kind of good (ref 10): orange, teal, cream, slate and rust; never yellow or green.
- Magnetic clamps holding each row (ref 11) and one docking port per parcel (ref 11): loads are held, and craft dock.
- Red position lights along the stack (refs 6 to 9).

**Wing D · residential (36 homes): cylinder hab ring.** Purpose: homes, like wing A, but its own look so the two
home wings are told apart.
- Grey-white cylinder modules across the wing with coloured line bands (ref 12): a band marks the home's line.
- Ribbed rings at each module end and red valve wheels on the fluid lines (ref 12): joints and shut-offs.
- A truss bridge joining the modules (ref 12): the walkway and cable run.

**Wing E · manufacture (24 workshops): industrial hull.** Purpose: making parts for the station. The outside must
show heavy work, heat and loading.
- Dark gunmetal armoured blocks (refs 10, 11): the workshop halls.
- A gantry crane over the parcel and one robot arm (refs 6 to 9): loading parts in and out.
- Round fan radiators (refs 6 to 9) and vent grilles glowing with heat: the heat a workshop makes.
- Magnetic clamps on the deck edge (ref 11).

**Wing F · infrastructure (12 plant rooms): service truss.** Purpose: air, water, power and data for the station.
The outside must show the plant itself.
- An open truss frame (refs 4, 12): carries the plant.
- Bundled white tanks (ref 4): air and water stores.
- Radiator fins and a solar array (ref 4): heat out and power in.
- Red valve wheels on the pipes (ref 12): shut-offs.

## Status

Demo only (operator, 2026-12-04: "demo only for now", then "do all we discussed"). Drawn in the report's demo on every
parcel: the deck-1 and deck-3 faces carry the full kit, and each deck-2 parcel carries the same kit at the size of its
4.5 m band of the side wall. The station's centre (power plant, hub, operations ring, government core) is drawn in its
own section from the 2nd and 3rd references of the operator's second set; there the Polis chamber is in the hub and the
Immigration Center in the government core's sphere, as in the builder model. Nothing in the live Genesis model changes;
the live Grid Station View changes only on the operator's word.
