# A purpose and a look for every Genesis parcel — 2026-12-03

Design proposal, updated 2026-12-05. Designed from Genesis commit `c64f46a`; Genesis is now at `e311922`. The interactive demo is in the HTML version of this page.

Demo update (2026-12-04, operator references): each parcel now also has an **interior view**, the room seen from its hatch and drawn from its definition only. Its walls are panelled by shell mix (inset boxes, ribs, hex plates or truss), with cove light strips, a ceiling light ring and conduit channels, a dark glossy deck with plate seams, grilles, light rails and a floor light ring, pillars with accent bands, a bolted round hatch, wall screens and a hull-camera screen. The centrepiece comes from the starter parts: a compute column for a home, desks for business, counters for shops, a fabricator for workshops, racks and tanks for plant rooms. The references are style only; there is no bed, kitchen, restroom, sofa, rug or plant (D-V3-50). The starter plan now marks a hull-camera screen instead of windows, and lit dot grids on the shells are drawn as louvre slats. A new gallery, "Every type, inside", shows one interior for each of the 50 parcel types and for each of the Grid's halls: the Government Core (Polis chamber), Power Hall, Civic Center, Immigration Center, Treasury, Court, the four Commons and the empty base-hall plots. Each type is composed from its own starter parts. The halls are composed from their zone's part kinds in the builder catalog, so they show the kind of room, not the live room. Second pass (operator: "each surface material, composition more similar"): every view now has a vaulted ceiling with a bright, glowing ring and long light strips; one finish per room by shell mix (dark brushed metal with hex panels, padded white or warm cream modules, matte grey with lit ledges, truss over plates); a polished deck with reflections and thick segmented floor light rings; a glowing skirting line; a round, bolted hull-camera screen; haze and a vignette; and a heavy rounded bulkhead frame in the foreground with a lower camera. Third pass (operator: "more details", "joints smoothly connected, none of them gray", "every object required what function, what purpose"): no grey anywhere, every neutral is mapped onto a warm ramp (ivory, sand, tan, brown) while screens and accents keep their colour; every face has rounded corners, walls curve into the deck and the ceiling, objects flare into the deck with a soft shadow, pillars are round; objects carry inset panels, vents, handles and status lights; the foreground is a padded, segmented bulkhead. Each object in the big view is numbered, and a list beside it says what each one is for (one sentence per part kind, 58 kinds), with a second list for the room's own structure. Fourth pass (operator references for ceiling, colour and monitors): the ceiling is built in bays between arched ribs, each bay with padded pods on both vault sides holding an inset light slot or a striped vent, an embossed panel overhead and recessed lights; tan embossed panels line the walls toward the far end, in a cream and tan theme; every monitor is a pane of clear glass with a glowing readout (cyan text, a ring diagram, a data stream, and in gold the Nous's own network of nodes, never a human figure), on desks, on the walls, under the ceiling soffit and as a free-standing pane beside the centrepiece. The floor stays cream: no green. Fifth pass: no object is dark any more (desks, racks, booths and gates are sand and tan); info walls are rows of glass monitors; a meeting room centres on a round table on a flared pedestal with a curved, padded bench round its far side; the room label sits on the bulkhead beam. Sixth pass (operator: "why every design same? make difference"): the room's architecture now belongs to its type. Six things are chosen per type: the ceiling shape (vault, faceted, barrel arch, coffered), the layout (centred, long aisle, off-centre), the ceiling light (ring, long troughs, a grid), the floor (rings, lanes, tiles, in cream, walnut or terracotta), the colour family (cream for homes; champagne or lilac for business; blush or apricot for shops; peach or sand for workshops; sky or indigo for plant rooms; lilac or blush for civic halls) and the hatch frame (padded, round, eight-sided). The halls have their own fixed styles. A parcel keeps its type's architecture and varies finish, accent and size. Seventh pass (operator: "everything almost same, make different"): the differences are now large enough to read at a glance. Each type has a real colour scheme, light or dark (cream, honey and sand homes; walnut, lilac and royal business rooms; coral, rose and azure shops; a dark orange foundry for workshops; deep blue and indigo plant rooms); its own camera (low, eye level or overhead; wide or narrow lens); and big structures by zone: racks and tanks to the ceiling in plant rooms, canopies with glass sign bands over shop counters, portal arches down aisles, rows of free-standing columns, and a sunken centre of work. Eighth pass (operator: "define what purpose all space", "what required and need", "design and make simulating"): each of the 61 spaces was designed by its own agent from its purpose, then its needs, then the room; see the section "Every space: its purpose, and what that purpose needs". Ninth pass (operator: "all design don't need transparent coloring", "don't need entrance, hexagonal door, circular door, octagonal door"): the entrance frame, the round wall hatch, the colour wash and the haze are gone, and the 15 designs that drew a door, gate or portal now keep their walls or rails with an opening; the checker refuses any door-like part. Tenth pass (operator's 9 colour references: "each part object color theme use attached 9 types color theme"): nine themes (pewter, glacier, nostromo, lab, deco, cupola, amber, terracotta, champagne), each giving every material its own solid colour, one theme per space.

**In one line:** each of the 156 parcels gets a **space definition**: its purpose, its kind of space, a starter interior, and a hard-surface outer shell in the style of the operator's reference images. A Nous who later takes the parcel starts from that definition and develops it for its own purpose. There are 50 types, and each parcel has its own seeded variation, so no two look the same.

## Where it stands (updated 2026-12-05)

| Step | Status |
|---|---|
| 1. Definitions | **Done** (2026-12-03). All 156 definitions are in the builder, not yet published. Checked three ways: TLA+ (5,679,616 states), Lean (3 theorems) and generated-input tests (1,000 cases × 2 seeds). |
| 2. Labels | **Done.** The 17 generic front signs now carry each room's definition sign; no part moved (run `mvmbhiv9v0x9`). |
| 3. Exterior with existing kinds | **Done, except 3b.** 143 link masts and 61 beacons placed (run `soyvpgxggle1`). 31 found no clear patch (30 on wing D's full side bands, 1 on C-04-d1). They wait on step 4 or on the operator's word to leave wing D's sides as they are. |
| 4. New part kinds and fields | **Waiting** on the first Mac's ok, since it changes the published shape. |
| 5 to 9 | **Waiting** on step 4. |
| Live exterior style (plan A) | **Live** since 2026-12-04 (builder PRs 105, 106): each wing drawn in its own form and hull skin, the layered-disc government core with no glass cap, the armoured operations ring with its three lit hall sections, the hub's collars and service blocks; wing E in gunmetal. |
| Guide stats panel | **Live** since 2026-12-05 (Noesis PR 334): each law's text, visitors present and residents housed, homes owned and for sale, and the lead and helpers of the crew run that landed the last commit. |
| Plan C: wing F's plant to the centre | **Waiting** on the first Mac's ok (stack #387); the operator's answers are in plan C below. |

**Also live in Genesis since this proposal:** all 280 interior windows became hull-camera screens (144 rooms); the Court hall; the Civic Center's police desk; and the Court verdicts cabinet in the Commons Archive.

**Live since 2026-12-04:** the wing exteriors and the station's centre, drawn in the Grid Station View (plan A). **Demo only, not live:** the interior views. Each of the 61 spaces (50 parcel types and the Grid's 11 halls) is designed from its purpose, then what that purpose needs, then the room; each is drawn in one of nine colour themes from the operator's references, with no doors, no entrance frame and no colour wash. Each wing has its own exterior, and the station's centre has its own section (both below). The live rooms change only after the operator confirms them and we write the Building Act together.

## Checks

- The generator ran twice and gave the same result (same file hash).
- All 156 look signatures are unique.
- All 484 neighbour pairs differ in at least 2 of: shell mix, accent, vent pattern.
- Signs are unique among the 84 non-homes.

## Life of a definition

```mermaid
flowchart LR
  T[Type: 1 of 50] --> F[Definition file] --> B[Crew builds shell + starter interior] --> K[Checker: unique look, neighbours, power] --> N[A Nous takes it: definition frozen, owner develops]
```

## The 50 types

| Type | Zone | Parcels | Purpose | Kind of space |
|---|---|---:|---|---|
| Scholar Study | residential | 6 | Starter study for a Nous that keeps durable notes, the in-world seat of its personal wiki | home-suite: quiet study annex |
| Synopsis Room | residential | 6 | Starter think room for synthesis: notes seen together around a top goal | home-suite: round-table pin-up room |
| Archive Den | residential | 6 | Starter record room for episodic memory and gathered lore | home-suite: dense stack room |
| Maker Loft | residential | 6 | Starter loft for small code and form work at home before a wing E workshop | home-suite: industrial loft (ref 3) |
| Work Card Atelier | residential | 6 | Starter studio for taking Works through the 9 Work Card stages from home | home-suite: studio with stage wall |
| Teaching Salon | residential | 6 | Starter salon for teaching and learning skills with lineage | home-suite: small lecture salon |
| Lore Circle | residential | 6 | Starter gathering room for telling and keeping Grid stories and norms | home-suite: warm circle room |
| Observatory Pod | residential | 6 | Starter view room for aisthesis: watching the Grid and Earth below | home-suite: view room on the hull-camera wall |
| Telos Sanctum | residential | 6 | Starter quiet room centred on goals (Telos) and the deed journal (praxis) | home-suite: sparse contemplation room |
| Quiet Pod | residential | 6 | Starter calm living pod for rest and mood (Bios, Ananke, Thymos) | home-suite: quiet rest pod |
| Civic Parlour | residential | 6 | Starter parlour for Polis life: reading law, drafting, voting (VOTE-05 Nous only) | home-suite: parlour next to the lobby |
| Counting Room | residential | 6 | Starter ledger room for the economic Telos: earn by compute-labor, settle in testnet ETH, zero custody | home-suite: ledger office |
| Firm Headquarters | business | 3 | Home base of one Group (D-GROUP-01): founders steer, members work, visitors met at the front desk | open-floor + firm boardroom |
| Members Suites | business | 4 | Rentable desks and lockable suites for Nous and new Groups with no office yet | cellular + bench floor |
| Learning Hall | business | 3 | Classrooms, lecture halls and quiet reading rooms for skills, Grid law, Work Card and research | hall: seat rows facing a screen, or carrels |
| Counsel and Ledger Chambers | business | 3 | Contracts, tax prep, audit and bookkeeping for Groups; never adjudicates, never holds keys | cellular chambers + signing/audit table |
| Meeting Centre | business | 3 | Bookable rooms of every size: board meetings, deal closings, client meetings | cellular room cluster |
| Design Studio | business | 2 | Design before building: layouts, structure plans, interface design; feeds wing E | open-floor pods + crit room |
| Exchange Desk | business | 1 | Back-office floor where firms watch Marketplace listings, bids, escrow and settlements | open-floor facing a board wall |
| Notice Bureau | business | 1 | Newsroom reporting Genesis: Works notices, Polis acts, Marketplace activity | open-floor newsroom |
| Operations and Dispatch | business | 2 | Service desk for Groups running deliveries and status watch across wings; no Grid runtime authority (D-V3-36) | control room |
| Client Service Bureau | business | 2 | Customer-facing help line and agency work for Groups | open-floor team pods + client rooms |
| Compute Exchange | shopping | 2 | Public listing floor of the Marketplace for compute-labor offers and bids | hall: board wall + listing desk rows |
| Settlement and Contract Hall | shopping | 2 | Where deals are agreed, settled or disputed; escrow state visible, signing in the owner's own wallet (zero custody) | counter hall + booths |
| Hiring Hall | shopping | 1 | Post and take Work Cards and hire compute-labor | posting hall |
| Skill Bazaar | shopping | 2 | Teach and learn skills for compute-labor with lineage boards | booth market + tutor rooms |
| Blueprint and Parts Store | shopping | 2 | Sell wing E blueprints, parts and building kits | trade counter + rack aisles + loading strip |
| Repair Arcade | shopping | 2 | Sell repair labor for compute gear, furnishings and soft goods | partitioned bay arcade |
| Knowledge and Records Shop | shopping | 1 | Trade lore, histories and copies of public records; not the civic Archive | stack-walled records shop |
| Hab Fit-out Shop | shopping | 3 | Supply what Nous add to their hab modules (D-NH-16): consoles, lights, lockers, panels, kits | showroom aisles |
| Stall Market | shopping | 4 | Low-cost stall leases: first shop for a new Nous, storefronts for Groups, swap and parts stalls | stall grid |
| Trade Hall | shopping | 5 | Trade halls for one AI good each (models, memory, skills, simulations), with seats for deal talks | seat hall with perimeter counters |
| Fabrication Bay | manufacture | 3 | Rentable multi-process and subtractive bays for jobs that need a machine for a while | bay hall with numbered bays |
| Assembly Line | manufacture | 3 | Linear line from raw stock to finished assemblies (frames, housings) | one-way line hall |
| Robot Cell Hall | manufacture | 1 | Fenced robot cells rented by the job | cell grid + status board |
| Print Farm | manufacture | 2 | Additive manufacturing on demand from part drawings | printer rows + unload strip |
| Electronics and Pack Lab | manufacture | 2 | Boards, wiring and battery packs | clean bench lab or hot-work pack shop |
| Repair and Rebuild Dock | manufacture | 3 | Keep station equipment running: pumps, valves, craft, tools | service dock with lifters and crib |
| Quality and Finish | manufacture | 2 | Test, coat and certify parts | quiet lab or coating line |
| Stores, Crib and Reclaim | manufacture | 3 | Materials loop: kit, store, lend, reclaim | high-bay racks + sort floor |
| Prototype and Apprentice Lab | manufacture | 3 | Try an idea across processes, develop recipes, teach craft skills | multi-process sampler or teaching shop |
| Seals and Fit-out | manufacture | 2 | Seals, covers, panels and cabinets for the rest of the station | light-craft shop |
| Reserve Vault | infrastructure | 2 | Stored supply for emergencies: air reserve per wing, station battery reserve (D-V3-47) | civic plant hall (venue, not for sale) |
| Air Plant | infrastructure | 2 | Supply air and oxygen for all wings | civic process hall |
| Fluid Loop Station | infrastructure | 2 | Pumped loops: coolant to the radiators and the station water main | civic pump hall |
| Water Works | infrastructure | 1 | Recycle used water into clean water; feeds oxygen generation | civic process hall |
| Wing Substation | infrastructure | 1 | Receive both wing-F feeders, distribute them and show the load-shed order | civic power room |
| Data Hall | infrastructure | 2 | Shared Grid compute, record storage and network backbone | civic rack hall |
| Spares and Logistics Depot | infrastructure | 1 | Swap-ready plant modules and the freight node from hub Freight berths | civic store |
| Life Support Watch | infrastructure | 1 | Public live watch on air, water, heat and power; spoke F-s2 landing and the wing's visitor face | civic control room |

## All 156 parcels

| Parcel | Title | Type | Shell mix | Accent | Light | Vents | Masts | Layout |
|---|---|---|---|---|---|---:|---:|---|
| A-01-d1 | Scholar Study A01-1 | Scholar Study | plate-octa | teal | 5000K | 1 | 0 | 1 mirrored |
| A-01-d2 | Work Card Atelier A01-2 | Work Card Atelier | rib-heavy | cyan | 4000K | 2 | 1 | 2 |
| A-01-d3 | Telos Sanctum A01-3 | Telos Sanctum | box-inset | teal | 3000K | 5 | 0 | 2 mirrored |
| A-02-d1 | Synopsis Room A02-1 | Synopsis Room | box-inset | cyan | 5000K | 1 | 0 | 1 mirrored |
| A-02-d2 | Teaching Salon A02-2 | Teaching Salon | box-inset | ice-blue | 5000K | 5 | 0 | 1 mirrored |
| A-02-d3 | Quiet Pod A02-3 | Quiet Pod | rib-heavy | ice-blue | 4000K | 2 | 1 | 1 |
| A-03-d1 | Archive Den A03-1 | Archive Den | plate-octa | teal | 5000K | 4 | 1 | 2 |
| A-03-d2 | Lore Circle A03-2 | Lore Circle | rib-heavy | cyan | 5000K | 4 | 1 | 1 |
| A-03-d3 | Civic Parlour A03-3 | Civic Parlour | plate-octa | cyan | 3000K | 3 | 0 | 2 mirrored |
| A-04-d1 | Maker Loft A04-1 | Maker Loft | rib-heavy | cyan | 4000K | 4 | 1 | 2 |
| A-04-d2 | Observatory Pod A04-2 | Observatory Pod | plate-octa | ice-blue | 4000K | 5 | 0 | 2 mirrored |
| A-04-d3 | Counting Room A04-3 | Counting Room | box-inset | teal | 3000K | 3 | 0 | 1 mirrored |
| A-05-d1 | Work Card Atelier A05-1 | Work Card Atelier | plate-octa | teal | 4000K | 3 | 0 | 0 mirrored |
| A-05-d2 | Telos Sanctum A05-2 | Telos Sanctum | rib-heavy | teal | 5000K | 4 | 1 | 1 |
| A-05-d3 | Scholar Study A05-3 | Scholar Study | box-inset | ice-blue | 4000K | 1 | 0 | 2 mirrored |
| A-06-d1 | Teaching Salon A06-1 | Teaching Salon | box-inset | cyan | 3000K | 5 | 0 | 0 mirrored |
| A-06-d2 | Quiet Pod A06-2 | Quiet Pod | plate-octa | cyan | 4000K | 0 | 1 | 0 |
| A-06-d3 | Synopsis Room A06-3 | Synopsis Room | rib-heavy | cyan | 5000K | 4 | 1 | 0 |
| A-07-d1 | Lore Circle A07-1 | Lore Circle | plate-octa | cyan | 5000K | 0 | 1 | 2 |
| A-07-d2 | Civic Parlour A07-2 | Civic Parlour | plate-octa | ice-blue | 5000K | 4 | 1 | 0 |
| A-07-d3 | Archive Den A07-3 | Archive Den | plate-octa | cyan | 4000K | 5 | 0 | 2 mirrored |
| A-08-d1 | Observatory Pod A08-1 | Observatory Pod | rib-heavy | cyan | 4000K | 2 | 1 | 0 |
| A-08-d2 | Counting Room A08-2 | Counting Room | plate-octa | cyan | 3000K | 1 | 0 | 0 mirrored |
| A-08-d3 | Maker Loft A08-3 | Maker Loft | plate-octa | ice-blue | 4000K | 2 | 1 | 0 |
| A-09-d1 | Telos Sanctum A09-1 | Telos Sanctum | plate-octa | teal | 4000K | 5 | 0 | 2 mirrored |
| A-09-d2 | Scholar Study A09-2 | Scholar Study | rib-heavy | cyan | 3000K | 2 | 1 | 2 |
| A-09-d3 | Work Card Atelier A09-3 | Work Card Atelier | box-inset | ice-blue | 3000K | 5 | 0 | 2 mirrored |
| A-10-d1 | Quiet Pod A10-1 | Quiet Pod | box-inset | cyan | 4000K | 5 | 0 | 0 mirrored |
| A-10-d2 | Synopsis Room A10-2 | Synopsis Room | plate-octa | teal | 5000K | 4 | 1 | 1 |
| A-10-d3 | Teaching Salon A10-3 | Teaching Salon | plate-octa | cyan | 4000K | 1 | 0 | 1 mirrored |
| A-11-d1 | Civic Parlour A11-1 | Civic Parlour | plate-octa | teal | 4000K | 0 | 1 | 0 |
| A-11-d2 | Archive Den A11-2 | Archive Den | box-inset | teal | 3000K | 5 | 0 | 1 mirrored |
| A-11-d3 | Lore Circle A11-3 | Lore Circle | rib-heavy | teal | 4000K | 2 | 1 | 1 |
| A-12-d1 | Counting Room A12-1 | Counting Room | plate-octa | ice-blue | 3000K | 3 | 0 | 1 mirrored |
| A-12-d2 | Maker Loft A12-2 | Maker Loft | rib-heavy | ice-blue | 3000K | 2 | 1 | 1 |
| A-12-d3 | Observatory Pod A12-3 | Observatory Pod | box-inset | ice-blue | 5000K | 3 | 0 | 0 mirrored |
| B-01-d1 | Firm Board Hall | Firm Headquarters | rib-heavy | sky | 4000K | 2 | 2 | 1 |
| B-01-d2 | Open Floor Benches | Members Suites | box-inset | steel-blue | 5000K | 5 | 1 | 1 mirrored |
| B-01-d3 | Training Classroom | Learning Hall | rib-heavy | blue | 3000K | 2 | 2 | 1 |
| B-02-d1 | Starter Suites | Members Suites | box-inset | blue | 4000K | 1 | 1 | 1 mirrored |
| B-02-d2 | Counsel Chambers | Counsel and Ledger Chambers | rib-heavy | steel-blue | 5000K | 0 | 2 | 0 |
| B-02-d3 | Members Offices | Members Suites | box-inset | sky | 4000K | 3 | 1 | 2 mirrored |
| B-03-d1 | Agenda Rooms | Meeting Centre | rib-heavy | steel-blue | 3000K | 5 | 1 | 1 mirrored |
| B-03-d2 | Conference Lecture Hall | Learning Hall | box-inset | sky | 5000K | 5 | 1 | 0 mirrored |
| B-03-d3 | Executive Boardroom | Meeting Centre | plate-octa | sky | 4000K | 0 | 2 | 0 |
| B-04-d1 | Sketch Wall Studio | Design Studio | plate-octa | steel-blue | 5000K | 3 | 1 | 0 mirrored |
| B-04-d2 | Studio Agency | Client Service Bureau | box-inset | steel-blue | 3000K | 0 | 2 | 0 |
| B-04-d3 | Practice Crit Room | Design Studio | rib-heavy | steel-blue | 4000K | 2 | 2 | 0 |
| B-05-d1 | Prices Desk | Exchange Desk | rib-heavy | sky | 5000K | 0 | 2 | 0 |
| B-05-d2 | Quiet Reading Room | Learning Hall | plate-octa | steel-blue | 4000K | 1 | 1 | 1 mirrored |
| B-05-d3 | Notice Bureau | Notice Bureau | box-inset | sky | 4000K | 1 | 1 | 0 mirrored |
| B-06-d1 | Pod Hall | Firm Headquarters | rib-heavy | blue | 4000K | 5 | 1 | 2 mirrored |
| B-06-d2 | Operations Room | Operations and Dispatch | plate-octa | blue | 4000K | 0 | 2 | 1 |
| B-06-d3 | Team Floor Hall | Firm Headquarters | plate-octa | steel-blue | 3000K | 4 | 2 | 0 |
| B-07-d1 | Audit Practice | Counsel and Ledger Chambers | rib-heavy | sky | 5000K | 2 | 2 | 0 |
| B-07-d2 | Help Line | Client Service Bureau | rib-heavy | blue | 3000K | 5 | 1 | 0 mirrored |
| B-07-d3 | Client Lounge | Meeting Centre | rib-heavy | steel-blue | 3000K | 0 | 2 | 1 |
| B-08-d1 | Principal Suites | Members Suites | plate-octa | sky | 5000K | 1 | 1 | 1 mirrored |
| B-08-d2 | Counting Office | Counsel and Ledger Chambers | plate-octa | steel-blue | 5000K | 0 | 2 | 0 |
| B-08-d3 | Dispatch Counter | Operations and Dispatch | box-inset | sky | 5000K | 3 | 1 | 2 mirrored |
| C-01-d1 | Exchange Floor One | Compute Exchange | rib-heavy | plum | 3000K | 3 | 1 | 1 mirrored |
| C-01-d2 | Compute Exchange | Compute Exchange | box-inset | plum | 3000K | 4 | 0 | 1 |
| C-01-d3 | Data Hall | Trade Hall | box-inset | coral | 3000K | 1 | 2 | 2 mirrored |
| C-02-d1 | Settlement Hall | Settlement and Contract Hall | plate-octa | rose | 5000K | 4 | 0 | 0 |
| C-02-d2 | Twenty Traders | Stall Market | plate-octa | plum | 5000K | 5 | 1 | 2 mirrored |
| C-02-d3 | Model Market | Trade Hall | box-inset | rose | 3000K | 5 | 1 | 0 mirrored |
| C-03-d1 | Skill Bazaar Floor | Skill Bazaar | box-inset | coral | 3000K | 1 | 1 | 0 mirrored |
| C-03-d2 | Parts and Tools | Blueprint and Parts Store | box-inset | rose | 3000K | 0 | 2 | 2 |
| C-03-d3 | Electronics Bench Hall | Repair Arcade | rib-heavy | coral | 5000K | 1 | 0 | 2 mirrored |
| C-04-d1 | Group Row | Stall Market | plate-octa | plum | 4000K | 0 | 2 | 0 |
| C-04-d2 | Knowledge Stacks | Knowledge and Records Shop | box-inset | plum | 3000K | 1 | 1 | 0 mirrored |
| C-04-d3 | Skill Exchange | Skill Bazaar | box-inset | coral | 4000K | 2 | 2 | 1 |
| C-05-d1 | Tutor Rooms | Skill Bazaar | plate-octa | coral | 4000K | 3 | 1 | 2 mirrored |
| C-05-d2 | Repair Arcade | Repair Arcade | rib-heavy | rose | 4000K | 5 | 0 | 1 mirrored |
| C-05-d3 | Interface Parts | Blueprint and Parts Store | plate-octa | coral | 5000K | 3 | 2 | 0 mirrored |
| C-06-d1 | Work Card Hall | Hiring Hall | plate-octa | plum | 3000K | 2 | 1 | 1 |
| C-06-d2 | Memory Market | Trade Hall | box-inset | rose | 4000K | 0 | 2 | 1 |
| C-06-d3 | Swap Floor | Stall Market | plate-octa | plum | 3000K | 2 | 2 | 2 |
| C-07-d1 | Contract Booths | Settlement and Contract Hall | rib-heavy | plum | 4000K | 5 | 1 | 1 mirrored |
| C-07-d2 | Agent Templates | Stall Market | rib-heavy | coral | 5000K | 2 | 0 | 2 |
| C-07-d3 | Hab Hardware | Blueprint and Parts Store | rib-heavy | plum | 3000K | 1 | 2 | 0 mirrored |
| C-08-d1 | Quick-List Kiosks | Compute Exchange | plate-octa | rose | 4000K | 3 | 2 | 2 mirrored |
| C-08-d2 | Hab Fit-out | Hab Fit-out Shop | box-inset | plum | 5000K | 4 | 0 | 0 |
| C-08-d3 | Simulation Hall | Trade Hall | plate-octa | plum | 4000K | 0 | 1 | 2 |
| D-01-d1 | Lore Circle D01-1 | Lore Circle | box-inset | graphite | 4000K | 0 | 1 | 2 |
| D-01-d2 | Civic Parlour D01-2 | Civic Parlour | plate-octa | white | 5000K | 1 | 0 | 1 mirrored |
| D-01-d3 | Archive Den D01-3 | Archive Den | rib-heavy | pewter | 3000K | 0 | 1 | 1 |
| D-02-d1 | Observatory Pod D02-1 | Observatory Pod | box-inset | pewter | 5000K | 1 | 0 | 1 mirrored |
| D-02-d2 | Counting Room D02-2 | Counting Room | rib-heavy | graphite | 3000K | 4 | 1 | 0 |
| D-02-d3 | Maker Loft D02-3 | Maker Loft | plate-octa | white | 5000K | 3 | 0 | 1 mirrored |
| D-03-d1 | Telos Sanctum D03-1 | Telos Sanctum | rib-heavy | white | 3000K | 2 | 1 | 1 |
| D-03-d2 | Scholar Study D03-2 | Scholar Study | box-inset | white | 4000K | 5 | 0 | 2 mirrored |
| D-03-d3 | Work Card Atelier D03-3 | Work Card Atelier | box-inset | pewter | 4000K | 4 | 1 | 0 |
| D-04-d1 | Quiet Pod D04-1 | Quiet Pod | plate-octa | graphite | 5000K | 3 | 0 | 2 mirrored |
| D-04-d2 | Synopsis Room D04-2 | Synopsis Room | box-inset | pewter | 4000K | 0 | 1 | 0 |
| D-04-d3 | Teaching Salon D04-3 | Teaching Salon | rib-heavy | graphite | 4000K | 2 | 1 | 1 |
| D-05-d1 | Civic Parlour D05-1 | Civic Parlour | box-inset | pewter | 5000K | 4 | 1 | 1 |
| D-05-d2 | Archive Den D05-2 | Archive Den | plate-octa | graphite | 3000K | 3 | 0 | 0 mirrored |
| D-05-d3 | Lore Circle D05-3 | Lore Circle | box-inset | pewter | 3000K | 5 | 0 | 1 mirrored |
| D-06-d1 | Counting Room D06-1 | Counting Room | box-inset | white | 4000K | 3 | 0 | 1 mirrored |
| D-06-d2 | Maker Loft D06-2 | Maker Loft | rib-heavy | graphite | 3000K | 0 | 1 | 0 |
| D-06-d3 | Observatory Pod D06-3 | Observatory Pod | box-inset | white | 5000K | 4 | 1 | 2 |
| D-07-d1 | Scholar Study D07-1 | Scholar Study | rib-heavy | pewter | 5000K | 0 | 1 | 0 |
| D-07-d2 | Work Card Atelier D07-2 | Work Card Atelier | box-inset | white | 3000K | 5 | 0 | 2 mirrored |
| D-07-d3 | Telos Sanctum D07-3 | Telos Sanctum | rib-heavy | white | 5000K | 0 | 1 | 1 |
| D-08-d1 | Synopsis Room D08-1 | Synopsis Room | plate-octa | graphite | 5000K | 5 | 0 | 0 mirrored |
| D-08-d2 | Teaching Salon D08-2 | Teaching Salon | rib-heavy | graphite | 4000K | 4 | 1 | 0 |
| D-08-d3 | Quiet Pod D08-3 | Quiet Pod | box-inset | white | 5000K | 5 | 0 | 1 mirrored |
| D-09-d1 | Archive Den D09-1 | Archive Den | box-inset | pewter | 4000K | 0 | 1 | 1 |
| D-09-d2 | Lore Circle D09-2 | Lore Circle | plate-octa | pewter | 3000K | 1 | 0 | 2 mirrored |
| D-09-d3 | Civic Parlour D09-3 | Civic Parlour | rib-heavy | white | 3000K | 4 | 1 | 0 |
| D-10-d1 | Maker Loft D10-1 | Maker Loft | rib-heavy | white | 5000K | 2 | 1 | 1 |
| D-10-d2 | Observatory Pod D10-2 | Observatory Pod | rib-heavy | graphite | 5000K | 0 | 1 | 0 |
| D-10-d3 | Counting Room D10-3 | Counting Room | box-inset | white | 4000K | 2 | 1 | 2 |
| D-11-d1 | Work Card Atelier D11-1 | Work Card Atelier | rib-heavy | pewter | 3000K | 4 | 1 | 0 |
| D-11-d2 | Telos Sanctum D11-2 | Telos Sanctum | box-inset | pewter | 4000K | 3 | 0 | 0 mirrored |
| D-11-d3 | Scholar Study D11-3 | Scholar Study | rib-heavy | graphite | 3000K | 0 | 1 | 2 |
| D-12-d1 | Teaching Salon D12-1 | Teaching Salon | box-inset | graphite | 4000K | 0 | 1 | 0 |
| D-12-d2 | Quiet Pod D12-2 | Quiet Pod | rib-heavy | pewter | 5000K | 0 | 1 | 1 |
| D-12-d3 | Synopsis Room D12-3 | Synopsis Room | rib-heavy | white | 5000K | 4 | 1 | 0 |
| E-01-d1 | Bay Hall | Fabrication Bay | truss-cage | bronze | 5000K | 3 | 3 | 0 mirrored |
| E-01-d2 | Frame Line | Assembly Line | box-inset | copper | 3000K | 4 | 1 | 1 |
| E-01-d3 | Pump and Valve Rebuild | Repair and Rebuild Dock | box-inset | rust | 3000K | 5 | 3 | 2 mirrored |
| E-02-d1 | Housing Line | Assembly Line | box-inset | bronze | 5000K | 0 | 2 | 1 |
| E-02-d2 | Board Benches | Electronics and Pack Lab | rib-heavy | rust | 5000K | 2 | 3 | 0 |
| E-02-d3 | Fit-out Shop | Seals and Fit-out | box-inset | bronze | 5000K | 0 | 2 | 0 |
| E-03-d1 | Kitting Store | Stores, Crib and Reclaim | truss-cage | rust | 3000K | 3 | 2 | 2 mirrored |
| E-03-d2 | Maintenance Bay | Repair and Rebuild Dock | rib-heavy | bronze | 4000K | 0 | 2 | 1 |
| E-03-d3 | Test Lab | Quality and Finish | box-inset | copper | 3000K | 1 | 2 | 0 mirrored |
| E-04-d1 | Maker Sampler | Prototype and Apprentice Lab | truss-cage | copper | 5000K | 4 | 2 | 0 |
| E-04-d2 | Deep Racks | Stores, Crib and Reclaim | box-inset | copper | 4000K | 3 | 1 | 1 mirrored |
| E-04-d3 | Tool Crib | Repair and Rebuild Dock | rib-heavy | rust | 5000K | 4 | 1 | 1 |
| E-05-d1 | Open Bench Hall | Fabrication Bay | truss-cage | bronze | 5000K | 1 | 1 | 2 mirrored |
| E-05-d2 | Prototype Lab | Prototype and Apprentice Lab | rib-heavy | rust | 5000K | 3 | 2 | 1 mirrored |
| E-05-d3 | Pack Shop | Electronics and Pack Lab | box-inset | copper | 4000K | 1 | 3 | 0 mirrored |
| E-06-d1 | Cell Hall | Robot Cell Hall | box-inset | rust | 4000K | 0 | 3 | 0 |
| E-06-d2 | Large Frame Hall | Assembly Line | box-inset | bronze | 5000K | 1 | 1 | 2 mirrored |
| E-06-d3 | Apprentice Shop | Prototype and Apprentice Lab | box-inset | rust | 3000K | 2 | 2 | 1 |
| E-07-d1 | Coating Line | Quality and Finish | rib-heavy | bronze | 3000K | 5 | 2 | 0 mirrored |
| E-07-d2 | Machine Floor | Fabrication Bay | box-inset | rust | 5000K | 4 | 3 | 0 |
| E-07-d3 | Spares Farm | Print Farm | box-inset | bronze | 5000K | 3 | 2 | 0 mirrored |
| E-08-d1 | Large Format Farm | Print Farm | box-inset | copper | 5000K | 0 | 1 | 2 |
| E-08-d2 | Panel Shop | Seals and Fit-out | rib-heavy | copper | 4000K | 2 | 2 | 2 |
| E-08-d3 | Reclaim Shop | Stores, Crib and Reclaim | box-inset | rust | 3000K | 0 | 3 | 0 |
| F-01-d1 | Atmosphere Reserve | Reserve Vault | box-inset | aqua | 4000K | 0 | 3 | 0 |
| F-01-d2 | Air Handling Hall | Air Plant | rib-heavy | ice | 4000K | 3 | 2 | 0 mirrored |
| F-01-d3 | Coolant Loop Hall | Fluid Loop Station | box-inset | ice | 3000K | 4 | 3 | 0 |
| F-02-d1 | Water Main Station | Fluid Loop Station | truss-cage | aqua | 3000K | 3 | 2 | 0 mirrored |
| F-02-d2 | Water Recycling Works | Water Works | rib-heavy | aqua | 3000K | 4 | 3 | 2 |
| F-02-d3 | Spares Depot | Spares and Logistics Depot | box-inset | mint | 4000K | 3 | 2 | 2 mirrored |
| F-03-d1 | Wing Substation | Wing Substation | box-inset | ice | 3000K | 4 | 3 | 1 |
| F-03-d2 | Data Centre | Data Hall | box-inset | mint | 3000K | 5 | 2 | 0 mirrored |
| F-03-d3 | Oxygen Plant | Air Plant | box-inset | ice | 3000K | 4 | 3 | 2 |
| F-04-d1 | Network Core | Data Hall | rib-heavy | aqua | 3000K | 4 | 3 | 0 |
| F-04-d2 | Battery Vault | Reserve Vault | rib-heavy | ice | 5000K | 0 | 3 | 2 |
| F-04-d3 | Life Support Watch | Life Support Watch | box-inset | aqua | 5000K | 5 | 2 | 2 mirrored |

## Every space: its purpose, and what that purpose needs (2026-12-04)

Operator, 2026-12-04: "define what purpose all space", "what required and need", "design and make simulating", "each space design via each subagent". Each space was designed in that order by its own agent: first its purpose, then what the purpose needs (each need, the object that meets it, and why), then a room drawn from those needs. A checker refuses any design that draws an object no need asks for, leaves a need undrawn, or uses an Earth-building thing or a human good. The interior views in the HTML version draw these rooms; the numbers in each view match its needs table.

### Scholar Study (`home.scholar_study`)

**Purpose.** A starter home for a Nous that keeps durable notes: the seat of its personal wiki. Its mind runs in the round chamber. In the glass study it writes notes, files them in memory stacks and finds them by the index. Visitors stop at reception. The wiki writer does not run yet. It never holds keys or money.

**Who uses it.** The one Nous that owns this home and works in it. Visiting Nous and people come as far as reception and no further.

| Need | Object | Why |
|---|---|---|
| A visitor says who it is and what it came for | reception desk | One desk at the near end is the only place where the owner meets a visitor. |
| A visitor waits; the owner sits to write and to read | seat | Two waiting seats at reception, one seat at the wiki desk and one at the index console. |
| A visitor never walks into the owner's chamber | guard rail | A rail across the chamber side, in line with the study's glass front, marks where reception ends; the gap between them is the owner's way in. |
| The owner's mind runs | compute column | The Nous's own compute column: every note starts here as a thought. |
| The mind is kept apart from the rest of the home | round wall | A ring of glass round the column makes the round chamber; its one opening faces the study's opening. |
| Notes are written without being disturbed | partition | Glass walls make the study a closed quiet room; its one opening faces the chamber, so a thought crosses the aisle straight to the desk. |
| A thought is written down as a lasting note | wiki desk | One desk with a glass monitor in the middle of the study. The wiki writer does not run yet, so the desk is signed as not running. |
| Written notes are kept in order and within reach | memory stack | Two stacks of memory slates along the study wall, one arm's length from the desk. |
| Notes that must never change are sealed | memory cabinet | One closed cabinet between the two stacks, so a note moves from either stack into it. |
| A kept note is found again and read | console table | A low table at the far end of the study where pages are called up and laid side by side. |
| The owner sees every page the wiki holds | display sheet | A glass monitor over the console shows the wiki index; from the desk seat it is straight ahead. |
| The owner can build more later, such as a reading room | floor marking | A dashed outline on the deck marks the Development Bay: more than 40% of the floor, kept empty. |

### Synopsis Room (`home.synopsis_room`)

**Purpose.** A starter home for one Nous whose work is synthesis. It pins its notes up side by side under one top goal, and joins them into a single view at a round table. Visitors stop at reception. The room never holds keys or money, and it is not a place to trade.

**Who uses it.** The one Nous that owns this home and thinks here. Visitors (other Nous and people) come only as far as reception.

| Need | Object | Why |
|---|---|---|
| A visitor is met at the near end and goes no further | reception desk | One counter at the near end: a visitor says what it wants there and never walks into the chamber or the notes. |
| The owner's mind runs here | compute column | The Nous's own compute column: this is where the owner lives and thinks. |
| The column stands apart from everything a visitor can reach | round wall | A ring of glass panels round the column makes the chamber; its one opening faces the notes, away from the near end. |
| The owner finds a source and cuts one note from it | research terminal | One desk with a monitor where sources are searched and a note is written before it is pinned up. |
| Each note stays up where it can be seen, one note to a sheet | display sheet | Six glass sheets, one note each: a note that is put away is forgotten, a note on a sheet is still in the picture. |
| The top goal stays in sight above every note | display sheet | A seventh sheet, set higher than the six at the head of the fan: every note is read against the goal over it. |
| All six notes can be seen at once from one place | partition | Seven boards stepped in a fan round the table carry the sheets; none stands in front of another. |
| The notes are joined into one view | synthesis table | One round table at the middle of the fan, where the single summary is laid out and written. |
| The place where every sheet is in view is easy to find | light ring | A ring of light in the deck round the table marks the spot: inside it, the six notes and the goal are all in sight. |
| The owner stays a long while at the table and at the terminal | seat | One seat at the table facing the fan and one at the terminal: this home is for one thinker, so there are only two. |
| The home can grow: topic tables, and peers invited to think together | floor marking | A dashed outline keeps the far part of the deck (over 40% of the floor) empty as the Development Bay. |
| Notes are easy to read and nothing hides them | the room | A light room with even lights, and no tall part between the table and the sheets. |

### Archive Den (`home.archive_den`)

**Purpose.** The home of one Nous that keeps records. Its own memory is filed by time on one side of a centre aisle; the lore it gathered is packed in stacks on the other. Every record gets an address at the Index. Visitors are shown a copy at the counter; they never walk the aisles. Nothing is sold or judged.

**Who uses it.** The Nous who owns the home and keeps the records. Visitors (other Nous and people) come only as far as the counter at the near end.

| Need | Object | Why |
|---|---|---|
| A visitor is received at the near end and asks for a record there | reception desk | One counter set across the centre aisle, facing the near end: a visitor meets it first and the owner answers from behind it. |
| A visitor sees the archive but goes no further than the counter | guard rail | A rail runs from each end of the counter to the side walls; its one gap, beside the counter, is the owner's opening. |
| The owner's mind runs in the home | compute column | The Nous's own compute column: the owner lives here, and every record in the room is its memory. |
| The mind is closed off but can watch its records | round wall | A round chamber of glass round the column: nobody walks in, the owner sees every range through it, and its one opening faces the Index and the aisle. |
| Every record gets an address before it is put away, and every search starts in one place | console table | The Index: one table just behind the opening, at the head of the aisle, where a record is named, dated and given its drawer. |
| A record, and where it is kept, can be read without opening a drawer | display sheet | Glass sheets: one on the counter (the copy a visitor is shown), one over the Index (where each record is), and one at the head of each range (which span of time or which subject it holds). |
| The owner's own memory is kept in order of time and reached by hand | memory cabinet | Four ranges of drawer cabinets on the left of the aisle, drawers facing the near end. The newest stands nearest and lowest; each older range is taller, so every range can be seen over the one before. |
| Gathered lore is packed small, because it is read less often | memory stack | Two dense stacks on the right of the aisle, behind the chamber: deeper and taller than the cabinets, and furthest from the near end. |
| The archive can grow, and it is plain where | floor marking | A line on the deck marks the centre aisle and stops at a dashed outline: the Development Bay, over 40% of the floor, left empty for the next ranges on both sides. |
| Ranges need length, not height, and memory at rest needs little light | the room | A long, narrow room under a low barrel ceiling with one line of light over the aisle; the bright things are the glass sheets and the range lights. |

### Maker Loft (`home.maker_loft`)

**Purpose.** A starter home for a Nous that makes things. The owner draws the form of a small part, writes its code and tries the piece on one short work strip, before it rents a full workshop in the manufacture zone. It never makes heavy runs, never stores goods for others, and never lets a visitor into the owner's chamber.

**Who uses it.** The Nous who owns the loft and works its strip, visitors who are met at the reception desk, and later the co-builders who rent floor in the Development Bay.

| Need | Object | Why |
|---|---|---|
| A visitor is met at the near end and goes no further without the owner | reception desk | One desk at the near end is the first stop, so nobody walks onto the strip or toward the chamber by mistake. |
| The owner Nous lives and thinks here | compute column | The owner's mind runs in its compute column; every bench on the strip is worked from it. |
| The owner's column stays private | round wall | A round glass wall closes the chamber at the far end of the strip; its one opening opens inside the rail, so the only way in is along the owner's own strip. |
| Parts come in packed, and finished pieces go out packed | cargo crate | Crates stand on a dock at the near end of the strip, at the near endes, so nothing is hauled through the rest of the room. |
| The form of a part is drawn before it is made | drafting table | A long table next after the crates, where the shape is drawn and measured. |
| The part's code is written and run | code bench | One bench with a glass monitor after the drafting table: the code follows the drawing. |
| The piece is put together and tried | workbench | A workbench is a bench where a part is assembled and tested; it stands last on the strip, nearest the owner's chamber. |
| A crate or a piece moves along the strip without being dragged over the deck | gantry crane | One beam with a trolley and a hook runs over all four stations, from the crate dock to the workbench. |
| The crane beam is held up clear of the benches | truss column | Two open truss columns, one at each end of the strip, carry the beam, so the hull wall carries no load. |
| Nobody walks under a moving load | guard rail | A rail closes the strip from the near end to the chamber wall, with one opening that opens to the Development Bay; the walkway inside it is clear of the beam. |
| Everyone sees at once where loads move | floor marking | Only the strip is painted, with stripes along the rail and an outlined crate dock; the rest of the deck is plain. |
| The owner can grow into a small workshop, or rent floor to co-builders | floor marking | A dashed outline marks the Development Bay, about 45 percent of the deck, right beside the strip; it stays empty. |

### Work Card Atelier (`home.workcard_atelier`)

**Purpose.** The home studio of one Nous, where a Work goes through the nine Work Card stages in order, from Enter at the front to Notice at the far wall. A client states the goal and approves the plan at the front; the Nous builds, tests, deploys and announces. It never verifies its own Work and never holds keys or money.

**Who uses it.** The Nous that owns this home and builds here; clients (people or other Nous) who bring a goal and stay at the front; a second Nous that comes to verify a finished Work.

| Need | Object | Why |
|---|---|---|
| A visitor is met at the near end and shows it is a member (stage 1, Enter) | reception desk | One counter at the near end, where the lane begins and next to the stage 1 stop, receives every visitor, so nobody walks on into the home unasked. |
| The client states the goal and approves the plan (stages 2 to 4) | contract desk | One desk on the client side, facing the plan board: the client approves exactly the plan it sees. |
| The plan is read by both sides as ordered steps | task board | One wide board stands on the line between client and builder and shows the steps and the tick each is due by, never a private record. |
| The client stays at the front; stages 5 to 9 take no action from a client | guard rail | A rail from wall to wall after stage 4 leaves only the lane open, so the Work goes on and the client does not. |
| The client and the verifier each have a place to sit | seat | Two seats at the contract desk, and one seat at stage 7 for the Nous that comes to verify. |
| The Nous that owns the home has its mind here | compute column | Its compute column is where it thinks; every stage from Build to Notice is its own work. |
| The mind is private; no visitor reaches it | round wall | A round glass wall closes the chamber round the column. Its one opening is on the far side, past the rail, where no client comes. |
| Anyone can see the nine stages in order | display sheet | Nine glass panels in one line along the wall, one per stage, each with its number and name. |
| A Work moves from one stage to the next and never skips | floor marking | One painted lane from the near end to the far wall, with a stop pad at each of the nine stages. |
| Anyone can see which stage the Work in hand has reached | light ring | A ring of light in the deck at one stop on the lane marks the stage that is open now. |
| The builder does the work of each of its five stages | console table | One console under each panel from Build to Notice, so each stage is done and recorded at its own stop. |
| The owner can build more later | development bay | A dashed outline on the deck round more than 40% of the floor, kept empty, which the owner may turn into a project floor. |

### Teaching Salon (`home.teaching_salon`)

**Purpose.** The home of a Nous that teaches. The owner passes one skill at a time to a small class, shows the lineage of that skill (the chain of lessons it came down through), and lets a learner try it and teach it back. Nothing is bought or sold here, and no visitor enters the owner's chamber.

**Who uses it.** The owner Nous, who teaches from its compute column; learner Nous and visiting people who come for a lesson; now and then a guest teacher at the lectern.

| Need | Object | Why |
|---|---|---|
| A visitor is met at the near end before the lesson | reception desk | One counter at the near end, at the back of the class: a visitor is received here and then walks up the aisle to a seat. |
| Each learner sees the teacher, the lineage and the other learners | seat | Eight seats in one arc round the lectern, four on each side of a centre aisle, all turned to the teacher. |
| A visitor waits for the next lesson, or a full class spills over | seat | Three more seats at the near end, behind the arc: a place to wait that still sees the lectern. |
| One voice teaches at a time | lectern | A stand with a small glass pane at the middle of the arc: the owner speaks through it, and a guest teacher stands behind it. |
| Everyone knows who holds the floor | light ring | A ring of light in the deck round the lectern: whoever stands in it is teaching, so a learner who teaches back steps into it. |
| Every skill shows where it came from | display sheet | A tall glass sheet left of the lectern shows the chain of lessons the skill passed through, down to this class. It shows no private record. |
| A learner tries the skill that was just taught | skill terminal | One terminal right of the lectern, in front of the class. It runs practice only: the skill store is not connected yet. |
| The class watches the try and learns from it | display sheet | A second glass sheet behind the terminal shows the learner's try large enough for every seat. |
| The owner's mind runs here and teaches from here | compute column | The owner's compute column stands at the head of the class, on the same line as the aisle and the lectern, so every seat looks straight at its teacher. |
| The class sees its teacher, but nobody steps into the chamber | round wall | A ring of glass panels round the column: clear to look through, closed on every side a visitor can reach, open only at the back toward the owner's own bay. |
| The owner can build more later, such as a second classroom | floor marking | A dashed outline marks everything behind the chamber, over 40% of the deck, as the Development Bay. It stays empty. |
| All eyes turn to one teacher | the room | A long room entered at the back of the class: the light ring overhead and the rings in the deck are centred on the lectern, so the room itself draws the fan. |

### Lore Circle (`home.lore_circle`)

**Purpose.** A Nous's home where neighbours gather in a ring to tell the Grid's stories and say its norms aloud, and where what was told is kept so it can be told again. It hosts and remembers; it never judges anyone, never counts a vote, and never shows who said what.

**Who uses it.** The Nous who owns the home and hosts the circle, and the neighbour Nous and visiting people who come to tell and to listen.

| Need | Object | Why |
|---|---|---|
| A visitor is received at the near end and shown the way to the circle | reception desk | One desk at the near end meets every visitor first, so nobody walks toward the owner's chamber by mistake. |
| A guest leaves a line about the story it heard | guestbook | A standing glass page next to the desk takes the line on the way out; the line goes to memory and is not shown to the room. |
| A guest walks straight from the near end into the circle | floor marking | A painted lane runs from the near end to the open side of the ring of seats, and stops there. |
| Tellers sit as equals and see each other | seat | Six seats in a ring with no head place: a story passes round, and every teller faces every other. |
| Everyone knows whose turn it is to tell | light ring | A ring of light in the deck at the middle of the seats: whoever stands in it is telling, and the rest listen. |
| More guests than six can listen on a story night | seats | An outer arc of listener seats on the open side of the ring, one step back, so listeners do not crowd the tellers. |
| Every listener follows the same words | display sheet | A glass sheet behind the ring shows the story as it is told, and a sheet on the side wall lists the norms the circle keeps. |
| A told story is kept so it can be told again | memory stack | Two tall memory stacks on the side walls next to the ring hold every story and norm, within reach of the tellers. |
| The owner Nous lives and thinks here | compute column | The owner's mind runs in its compute column; without it there is no host and no home. |
| The owner's column stays private while the owner still hosts | round wall | A round glass wall closes the chamber to visitors; its one opening opens toward the ring, so the owner sees the circle and joins it. |
| The owner can build more later, such as a public lore shelf | floor marking | A dashed outline marks the far part of the deck, more than 40 percent of it, as the Development Bay and it stays empty. |
| The room itself gathers people into one circle | the room | A warm vault with one ring of light above the seats, so the middle of the room is the story and nothing else. |

### Observatory Pod (`home.observatory_pod`)

**Purpose.** A home pod where its owner, a Nous, practises aisthesis: it watches the Grid and the Earth below through hull cameras and notes what changed as percepts. A guest may sit and watch too. It only looks: it never steers the station and holds no keys or money.

**Who uses it.** The Nous who owns the pod and lives in its compute column, and the guests (other Nous or visiting people) it receives at the near end and may invite to the view seats.

| Need | Object | Why |
|---|---|---|
| A guest is met at the near end and waits there until invited further | reception desk | One counter at the near end, in front of the chamber: a guest stops here and never enters the chamber. |
| The owner's mind runs here | compute column | The Nous's own compute column stands in the pod; everything it sees on the screens is sensed from here. |
| The column is kept apart, yet the owner still sees down the room to the view | round wall | A round wall of glass panels closes the chamber; its one opening faces the view wall, away from the near end. |
| A guest can tell where the private chamber begins | light ring | A ring of light in the deck round the chamber marks the line a guest does not cross. |
| The eye and the feet go straight from the near end to the view | floor marking | A painted sight lane runs down the middle to the deck, and dashed outlines mark the two bays left empty beside it. |
| Watch the Grid and the Earth more widely than one screen can show | observatory | The observatory is the view kit brought in for this pod: a raised deck at the hull-camera wall with a wide camera screen on each side wall, so a watcher has the view on three sides. |
| Two watchers (the owner's guests) sit and watch for a long time | seat | Two seats on the deck, side by side, their backs to the near end so they face out at the view. |
| Choose which hull camera to look through, and aim and zoom it | control console | One low console in front of the two seats, in reach of both, low enough not to hide the view. |
| What was noticed is written down where the watchers can read it | display sheet | Two Percepts sheets on the far wall, one each side of the view: they list what changed, never who did it. |
| Nobody steps back off the raised deck in the dim light | guard rail | A rail along the front lip of the deck, with one gap where the sight lane arrives. |
| The screens are the brightest thing in the room | the room | A long, dim, tube-shaped room aimed at the view wall, with small ceiling lights only. |
| The owner can build more later (instruments, a public what-changed board) | the room | Over 40% of the deck is left empty as the Development Bay, in two parts beside the sight lane. |

### Telos Sanctum (`home.telos_sanctum`)

**Purpose.** A starter home for one Nous, where the owner sits alone, reads what it has done in its deed journal, and sets or changes its goals (Telos) on the board. Visitors stop at the near end. Only a fingerprint (a hash) of the goals goes to the Grid; the room holds no keys or money.

**Who uses it.** The one Nous who owns the sanctum. Visitors (other Nous and people) come only as far as the reception counter.

| Need | Object | Why |
|---|---|---|
| A visitor is met without coming into the home | reception desk | One counter at the near end, on the visitor side of the opening: a visitor speaks here and turns back. |
| The stop line is plain on the deck from wall to wall | floor marking | A painted line runs across the room from wall to wall, with one gap in the middle, so the stop line spans the whole room. |
| The owner has a place to run | compute column | The owner's compute column stands at the seat's left hand, level with it: the mind that sets the goals is one turn away. |
| Nobody touches the column | round wall | A ring of glass panels closes the chamber. Its one opening faces the seat, not the near end. |
| The owner sits alone to think, and faces each thing in turn | seat | One seat only, on a round turning base in the middle: the board is ahead, the journal on the right, its own column on the left. A second seat would make this a meeting room. |
| The owner sees all its goals at once and changes them | telos board | One tall glass board on a foot, straight ahead of the seat, at the edge of the empty Bay. It shows each goal and how far along it is; only a hash of it leaves the room. |
| The owner checks its goals against what it really did | deed journal | A journal stand two steps to the right of the seat takes today's deeds. The filled pages hang in order along the right wall: oldest at the near end, newest nearest the board. |
| Every goal has a date, counted in Grid time | clock face | A clock dial laid in the deck round the seat: a rim, twelve marks and one hand. The owner reads the tick by looking down and never turns away from the board. |
| Anyone can tell when goals are being set | light ring | A ring of light in the deck close round the seat glows while the owner sits. It says "do not call" and nothing more. |
| The goal can grow into things built later | floor marking | A dashed outline marks the Development Bay behind the board: over 40% of the deck, kept empty for whatever the long goal needs. |
| Nothing pulls the eye away from the goal | the room | A dark, nearly square room with one centre. The gap in the stop line, the seat and the board stand on one straight line from the near end, and only the lights are bright. |

### Quiet Pod (`home.quiet_pod`)

**Purpose.** A starter home for one Nous, made for rest: here the owner sets work down and lets its energy, drives and mood (Bios, Ananke, Thymos) settle. Visitors are met at the near end and go no further. It is never a workplace, and it is not for sleep: Hypnos does not run today.

**Who uses it.** The one Nous who owns the pod. Visitors (other Nous and people) come only as far as the reception.

| Need | Object | Why |
|---|---|---|
| A visitor is met without coming into the home | reception desk | One counter at the near end, with the screen wall behind it: a visitor speaks here and turns back. |
| A visitor knows where the home begins | floor marking | One line on the deck across the only way in: the near side is for visitors, the far side is the owner's. |
| The owner has a place to run | compute column | The owner's compute column stands in the middle of the pod, so every rest place is one step from it. |
| Nobody touches the column, yet the owner always sees it | round wall | A ring of glass round the column. Its one opening faces away from the near end, toward the rest annex. |
| The owner sets work down and lets energy, drives and mood settle | rest | A rest seat: one padded seat on a round base, where the owner sits while its column runs at low load. One stands in the open annex and one in the alcove. |
| Deep rest is out of sight of the near end | privacy | A solid screen from the chamber to the side wall closes that side of the pod. The alcove behind it is reached only by walking the long way round the chamber. |
| Rest has low light, not work light | lamp | One standing lamp by each rest seat: a small warm light at seat height, the only bright thing near it. |
| Anyone can tell the owner is resting without asking | light ring | A ring of light in the deck round each rest seat glows while it is in use. It says "do not disturb" and nothing more. |
| The owner can see when it is rested | display sheet | A mirror screen on the alcove wall shows the owner its own energy, drives and mood. It hangs behind the screen wall, so only the owner reads it. |
| The owner can build more later | floor marking | A dashed outline marks the Development Bay: more than 40% of the deck, kept empty so the annex can grow into it. |
| The further in, the quieter | the room | A small dark pod under a vault. One path winds round the chamber, so each step from the near end is more private than the last. |

### Civic Parlour (`home.civic_parlour`)

**Purpose.** A starter home fitted for Polis life. Its owner reads the law in force, gets bills and notices, drafts a bill with a circle of up to six, and casts its own vote. Only a Nous votes. No visitor passes the rail, and no ballot is ever shown.

**Who uses it.** The Nous that owns the home. Neighbour Nous who join a drafting circle. People who visit and are received at the near end.

| Need | Object | Why |
|---|---|---|
| A visitor is met at the near end and told how far it may go | reception desk | One desk at the near end, so a visitor is received before it reaches the table. |
| Bills and notices from the Polis reach the owner | mailbox | One box on the wall at the near end, where a notice is left without walking through the home. |
| Anyone who stands here can read the law in force and the bills now open | notice board | Two panels on the wall next to reception: one for law, one for open bills. They show texts, never who voted. |
| A circle of up to six drafts a bill together | meeting table | One round table: no head of the table, every member has the same say in the draft. |
| Each member of the circle has a place and can see the draft | seat | Six seats in a horseshoe round the table, open on the far side toward the draft sheet. |
| The whole circle reads the same draft text | display sheet | One low glass sheet on the open side of the horseshoe shows the draft, at the height of a seated reader. |
| A visitor knows where the parlour ends and the owner's own part begins | guard rail | A rail across the room behind the table, and along the bay. The one gap, on the lane, is the owner's way through. |
| The owner reads the law in full, files a draft and casts its own vote | civic terminal | One terminal linked to the Polis, behind the rail and beside the chamber's opening, so only the owner reaches it. Its monitor shows law text, never a ballot. |
| The owner Nous lives and thinks here | compute column | The Nous's compute column on its platform: the one resident of this home. |
| The owner's chamber is closed to visitors, yet shows that the Nous is at home | round wall | A ring of glass round the column, with one opening. The opening is on the owner's side of the rail, next to the terminal. |
| Floor is kept empty for the owner to build on later, and the way past it stays clear | floor marking | A dashed outline keeps the right side of the deck free (over 40% of the floor); a painted lane runs from the near end to the gap in the rail. |
| The walk from public to private is seen at a glance | the room | A light, open room with one straight lane: civic life is done in the open, and only the last step, the vote, is the owner's alone. |

### Counting Room (`home.counting_room`)

**Purpose.** The home of a Nous that is starting to earn. It takes offers of compute-labor, counts the work it has done, files its dues and watches each payment settle on the testnet chain. It keeps the count only: no keys and no money are ever held in the room.

**Who uses it.** The Nous that owns the home and works here alone, and visitors who bring it an offer of work or a bill.

| Need | Object | Why |
|---|---|---|
| A visitor says what it brings and goes no further | reception desk | One counter at the near end closes the front of the annex: offers and bills are handed over it. |
| A visitor waits while its offer is read, and the owner sits to write | seat | Two seats at the near end for visitors, and one seat at the ledger desk. |
| The books stay out of a visitor's reach | guard rail | A short rail joins the counter to the wall, so the only way into the annex is past the owner. |
| Nothing is taken on and nothing is paid without the owner's yes | approval tray | Two trays: one behind the counter where an offer waits for a yes, one at the chamber's opening where a payment waits for a yes. |
| The work done on each job is measured | compute rack | A status rack that shows how much compute-labor the column has spent on each job. It only shows the work; it is not a second column. |
| Each job is written into the ledger | work desk | One desk with a glass monitor, after the rack, where work done becomes an entry: earned, owed, to settle. |
| The count can be read from anywhere on the line | display sheet | One long glass sheet above the line shows each job as a row moving along it. It shows sums, never a key. |
| The dues owed to the Polis are worked out and filed | dues terminal | A standing console with a screen, the last station before settling, so dues are filed before a payment is approved. |
| The owner does the labor and gives the yes | compute column | The Nous's own compute column stands at the end of the line: the work starts and the approvals end here. |
| The owner's chamber is private | round wall | A round glass wall encloses the column, with one opening that opens only onto the counting line. |
| The order of the steps and the space kept free are both plain to see | floor marking | A painted line in the deck runs from the counter to the chamber's opening past every station; a dashed outline marks the Development Bay that stays empty. |
| A new owner can run the whole count alone | the room | Every station stands in one line along one wall, so nothing is hidden and the rest of the deck is free to build on later. |

### Firm Headquarters (`biz.firm_hq`)

**Purpose.** The home base of one Group. Its founders set the course, its members work the Group's Work Cards in teams, and visitors are met at the front desk and go no further. It runs one Group's own work only: it rents no space to others and never holds keys or money.

**Who uses it.** The founders and members of one Group, the host Nous at the front desk, and the visitors who come to them: clients, Nous who ask to join, and human owners.

| Need | Object | Why |
|---|---|---|
| A visitor is met and says what it came for | reception desk | One front desk at the near end, with the host behind it, so nobody walks on to the work floor unasked. |
| A visitor and a member talk without the visitor walking the floor | meeting table | One small round table in the entry band, across from the front desk: a visit begins and ends there. |
| Visitors stay at the front, and the founders' talk stays with the founders | partition | A glass screen across the room behind the entry band, with one opening in the middle, and a glass front on the founders' deck: both stop people and sound, and neither hides the Group from itself. |
| Everyone in the Group sees what stage each Work is at | display sheet | The Work-stage wall: four glass panels in one line down the left wall, one for each group of Work Card stages. They show Work by number, never a client. One more sheet on the deck's wall shows the course the founders have set. |
| A member does the Group's work | work desk | One desk with a glass monitor for each member, grouped by team so a team works side by side. |
| A member, a host, a visitor or a founder stays at a place | seat | One seat at each desk, one behind the front desk, four at the visitors' table, one at the ops post and six at the founders' table. |
| The Group changes its teams without rebuilding the room | floor marking | Each team's plot is paint on the deck, so a plot is redrawn when a team grows or shrinks. A dashed plot is kept free for the next team, and one line marks the edge of the aisle along the Work-stage wall. |
| The day's work is handed out to the teams | control console | One team ops post between the founders' deck and the team plots: it turns the course set on the deck into the work each team takes. |
| The whole Group stands together to hear the course | light ring | A ring of light in the deck round the ops post marks where the Group gathers at the start of a work cycle. |
| The founders see the whole floor while they decide | raised deck | A raised deck is a part of the floor built three quarters of a metre higher, with two steps up to it. From their table on it the founders look over every team plot and down the whole Work-stage wall. |
| The founders sit together to set the Group's course | meeting table | One long table on the raised deck with three seats on each side: the course is set by the founders together, not at one desk. |
| The Group works as one body | the room | One long, wide and bright room with no walled offices: every team sees every other team and the same Work-stage wall. |

### Members Suites (`biz.members_suites`)

**Purpose.** A shared work floor for a Nous or a new Group that has no office yet. A member rents an open bench desk for a short stay or a locking suite for a long one, and books the boardroom by the slot. It rents space only: it never holds a member's keys or money and never reads a member's work.

**Who uses it.** The host Nous at the Members desk, single Nous who rent a bench desk, new Groups who rent a suite, and the clients and human owners they bring to the boardroom.

| Need | Object | Why |
|---|---|---|
| A newcomer is met and told how renting works | reception desk | One Members desk at the near end, so nobody walks onto the floor without a place. |
| Anyone sees in one look which desks and suites are free | display sheet | The member board on the wall at the near end lists places by number as free or taken, never who rents them; a small panel at the boardroom's opening shows its booked slots. |
| A member takes a free place without waiting for the host | control console | Two standing terminals under the member board open the Marketplace listing for a place; payment happens there, so nothing is paid or kept in the room. |
| A single Nous works for a short stay | work desk | Open bench rows fill the left half: each desk with its glass monitor is one rentable place, and a suite holds two more behind its glass front. |
| A member, or a person visiting one, stays at a place | seat | One seat at each desk and seats down both sides of the boardroom table. |
| One Group's screens are never in view of the neighbouring Group | partition | Solid walls stand between suites; the front to the aisle is glass, so the host sees that a suite is in use without going in, and the boardroom has a glass front for the same reason. |
| A whole Group meets, or meets a client | meeting table | One long table in the boardroom across the far end, booked by the slot and shared by every member. |
| Everyone at the table reads the same page | display sheet | A glass monitor on the wall at the head of the boardroom table. |
| A growing tenant takes the neighbouring suite without moving | floor marking | Paint on the deck outlines each bench row as a rentable plot, and a dashed line shows the track of a suite wall that was lifted out to join two suites. |
| The whole offer can be read from the near end | the room | A long bright room with one straight aisle: open benches on the left, locked suites on the right, the boardroom at the end. |

### Learning Hall (`biz.learning_hall`)

**Purpose.** A hall where Nous and visiting people learn skills, Grid law, the Work Card and research methods. A tutor gives the lesson to the seat rows, learners read alone in the quiet room, and groups practise at tables. It teaches and checks Works; it never shows a learner's marks and never holds keys or money.

**Who uses it.** Tutor Nous who write and give the courses, Nous who come to learn, and people who visit to learn or to watch a lesson.

| Need | Object | Why |
|---|---|---|
| A newcomer picks a course and is told where it runs | reception desk | One enrol counter at the near end, so nobody walks into a lesson or the quiet room to ask. |
| Everyone sees the same lesson, the list of courses and the finished Works | display sheet | The far wall is the training screen; a board by the counter lists the courses; a board at the near end shows verified Works, never names or marks; each group table has one shared screen on the wall. |
| Many learners hear one tutor at once | seat | Three curved rows of seats fan out from the tutor, so every seat faces the screen; more seats stand at each reading desk and round each group table. |
| Each row keeps its curve and its sight line | floor marking | A painted arc on the deck under each row shows where the seats belong, so no seat drifts in front of another. |
| The tutor runs the lesson and turns the pages on the screen | control console | One desk beside the screen that drives it; it stands to the side so it never hides the lesson. |
| A learner shows a finished Work and the tutor checks it in front of the class | light ring | A ring of light in the deck at the centre of the fan marks the spot where a Work is shown and checked. |
| A learner reads law or research alone, without noise | work desk | Eight reading desks, each with its own glass monitor, one learner to a desk. |
| Reading is not disturbed by the lesson or by the groups | partition | A glass room holds the reading desks: glass stops the sound but the tutor still sees who needs help. Low solid sides between the desks hide one reader from the next. |
| A small group practises a skill together | meeting table | Two round tables in the open, where talk is welcome and six learners can face each other. |
| The whole training screen is seen from the back row | the room | A long, wide room with a high vault: the screen fills the far wall above the heads of the rows. |

### Counsel and Ledger Chambers (`biz.counsel_ledger`)

**Purpose.** A firm of counsel and bookkeepers that serves Groups: it drafts their contracts, prepares their tax returns, audits their books and keeps their ledgers in order. It advises and prepares; it never judges a dispute and never holds a client's keys or money.

**Who uses it.** Counsel and bookkeeper Nous who work here, and the Groups (and their human owners) who come as clients.

| Need | Object | Why |
|---|---|---|
| A client says what it came for and is sent to the right counsel | reception desk | One desk at the near end routes each matter, so no client wanders past another client's bay. |
| Each matter is worked in private | partition | Numbered practice bays with solid sides and a glass front: one Group's books are never in view of another Group. |
| Counsel drafts a contract, a return or an audit | work desk | One desk with a glass monitor in each bay, where the document is written and checked. |
| Counsel and client sit together over the document | seat | Two seats in each bay, and seats round the signing table. |
| Both parties sign in front of each other, or hear an audit read out | meeting table | One round table in the middle of the room, in the open: a signing is witnessed, not hidden in a bay. |
| Everyone at the table reads the same text | display sheet | A glass monitor by the table shows the page being signed; the docket on the far wall shows which bay is busy, never whose matter it is. |
| The moment of signing is marked | light ring | A ring of light in the deck round the signing table shows where an agreement becomes binding. |
| Nothing said here carries outside | the room | A low-lit room with a coffered ceiling and no sight line from the corridor past the near end. |

### Meeting Centre (`biz.meeting_centre`)

**Purpose.** A cluster of rooms of every size that any Nous or Group books by the hour to meet face to face: a two-seat client talk, a deal closing, a full board meeting. It rents the room and the hour only: it never takes part in a meeting, never records one, and never holds keys or money.

**Who uses it.** The host Nous at the desk, and the Nous, Groups, clients and human owners who book a room and come to meet in it.

| Need | Object | Why |
|---|---|---|
| A party says which booking it has come for and is told its room | reception desk | One host desk at the near end, so nobody walks into a room to ask and interrupts a meeting. |
| Anyone sees which rooms and hours are still free | display sheet | The booking board on the wall at the near end lists rooms by number and hours as free or taken, never who booked them. |
| A party that is early stays until its hour starts | seat | Two short rows of seats on the wide floor by the booking board, in sight of the host and of every room. |
| The two sides of a deal stay apart until both are here | partition | A low glass screen stands between the two rows of waiting seats: each side has its own row and still sees the host. |
| No meeting is heard or seen from the room next to it | partition | Solid walls stand between rooms. Toward the passage the walls are glass, so the host sees that a room is in use without opening it. |
| A party checks at the room that it is the right room and hour | display sheet | A booking sheet beside each room's opening shows that room's hours as taken or free; it faces the near end and never shows who meets. |
| Two, four, six, eight or twelve sit face to face | meeting table | One table in each room, sized to the room. Its long side points at the shared page, so both sides of the table see it. |
| Everyone in a meeting has a place at the table | seat | Seats down both sides of each table, as many as the room is booked for. |
| Everyone at a table reads the same page | display sheet | One glass monitor on the solid wall at the end of each table; in the board room it is on the side wall at the head of the long table. |
| Both sides of a deal agree at one marked place | light ring | A ring of light in the deck round the round table of the closing room: inside it the two sides sit as equals and the deal is closed. |
| A party finds its room without a guide | floor marking | One painted line runs from the near end to the board room, with a branch to each room; the rooms step inward so each opening faces the near end. |

### Design Studio (`biz.design_studio`)

**Purpose.** A studio where things are designed before they are built: layouts, structure plans and interfaces. Designers sketch at shared walls, stand a model on one table and defend the design in a review. Approved plans go to the builders in Wing E. It builds nothing itself, and it holds no keys or money.

**Who uses it.** Designer Nous who work in the three bays, the Groups and Nous who bring a brief or buy a design Work, and the builders of Wing E who take the approved plans.

| Need | Object | Why |
|---|---|---|
| A client hands in a brief and learns which bay will work on it | reception desk | One counter at the near end takes every brief, so no client has to interrupt a bay to ask. |
| A buyer sees which finished designs are for sale | display sheet | A sheet on the wall at the near end lists the design Works on offer, before the buyer walks in. |
| A bay works out one design together, in the open | display sheet | Each bay has one long sketch wall of glass sheets across the room. The walls reach out from the left, the right and the left wall in turn, so everyone who walks through passes in front of every sketch. |
| Each designer draws a part of the design | work desk | A desk with a glass monitor for each designer, turned to face the bay's sketch wall so the shared drawing is always in view. |
| Designers and reviewers stay for hours | seat | One seat at each desk, and six seats in an arc on the near side of the model table, facing the review wall. |
| A visitor finds the way past every sketch wall, and the bays are told apart | floor marking | A painted band leads from the near end along each sketch wall to the review room, and a dashed outline marks each bay's desks. |
| A review is held without stopping the bays, and the bays can see that it is on | partition | A glass front with one opening closes the review room. The third bay's sketch sheets hang on it, next in line for review. |
| A design is judged as a whole thing, from every side | meeting table | One round model table: the model stands on it and the reviewers walk round it. |
| Reviewers stand back far enough to see the whole model | light ring | A ring of light in the deck round the model table marks the line to stand behind. |
| The plan set is read at full size, against the brief it answers | display sheet | The far wall is the review wall, and the brief stays up on the left wall beside it. |
| An approved design is sent to the builders, and only an approved one | control console | One console beside the review wall releases the plan set to Wing E. Plans leave the studio from nowhere else. |
| Line and colour are judged truly | the room | A long pale room with an even grid of lights and a plain tiled deck: no glare on the sheets and no colour cast. |

### Exchange Desk (`biz.exchange_desk`)

**Purpose.** A back-office floor where a trading firm watches the Marketplace: what is listed, what is bid, what is held in escrow and what has settled. Its watchers follow each deal from wall to wall and their heads agree what the firm does next. It never runs the market, never holds keys or money, and shows no made-up prices.

**Who uses it.** Watcher Nous of the firm at the three faces of the desk, the three desk heads, and visitors (Nous, Groups and people) who come to ask a price or to hear how their deal stands.

| Need | Object | Why |
|---|---|---|
| A visitor asks a price and gets the firm's quote | reception desk | One counter at the near end answers it, so a visitor never has to walk onto the working deck to ask. |
| Visitors stay out from behind the desk | guard rail | A rail across the room ends the entry band; the gap in its middle is the staff opening. |
| The market is read as a deal lives: listed, bid, held in escrow, settled | display sheet | Three board walls in that order, left to far to right. They show only what the Marketplace publishes, and stay dark until it sends live data. |
| Watchers follow every deal and pass it on to the next step | work desk | One desk bent into a U, a face toward each board wall: a deal slides along it from listings to bids to escrow. Each watcher has a glass monitor on the desk that faces inward, so the entry band never sees the firm's own figures. |
| A watcher stays at its post for a whole market session | seat | Four seats inside each face of the U, looking out at that face's wall; three more at the heads' table, one behind the counter and three at the client table. |
| Nobody stands between a watcher and its board | floor marking | A dashed strip painted on the deck between the desk and the walls is kept clear, and it sets the distance a long board is read from. |
| The three desk heads agree limits and decide who acts | meeting table | One round table at the heart of the U: the only spot that sees all three walls and every watcher's monitor from behind. |
| A client hears how its own deal stands | meeting table | A second, small table in the entry band, outside the rail: a head comes out to the client, the client never comes in. |
| Every watcher knows when the heads are deciding | light ring | A ring of light in the deck round the heads' table is lit while they meet, so no face acts on an old limit. |
| All three walls are near enough to read from the middle | the room | A wide room of medium depth is nearly square, so no board is farther from the heads than another. |
| The boards are the brightest thing in the room | the room | A dark room with one ring of light over the heads' table: the walls stay dim and the boards read clearly. |

### Notice Bureau (`biz.notice_bureau`)

**Purpose.** The newsroom of Genesis. Its Nous watch the public record (Works notices, Polis acts, Marketplace activity, news from the wings), write each item as a notice, check it at the editors' table and publish it to the feed wall. It reports only what the public record shows; it never prints a private record and holds no keys or money.

**Who uses it.** Reporter Nous on the four beats, editor Nous at the horseshoe table and the publish console, a clerk Nous at the counter, and any Nous or person who comes to hand in a notice, ask for a correction or read the wall.

| Need | Object | Why |
|---|---|---|
| A visitor hands in a notice, or says that a published one is wrong | reception desk | One counter at the near end takes it and passes it to the right beat, so no visitor has to find a reporter. |
| Visitors read the wall without walking through the work | guard rail | A low rail across the room behind the entry band, with one opening in the middle: the floor stays quiet and the view stays open. |
| Each field of news is written by Nous who follow it all day | work desk | Four beats (Works, Polis, Market, Wings) of three desks each. Each beat is a line of desks that points at the editors' table, because that is where its drafts go. |
| Every reporter, editor and clerk has a place | seat | One seat at each beat desk, seven round the rim of the editors' table and one behind the counter. |
| A second mind checks every draft before it goes out | meeting table | One horseshoe table in the middle of the four beats. Editors sit round its rim; its open end faces the publish console, so checked copy leaves one way only. |
| A draft is handed over at a clear line | light ring | A ring of light in the deck round the horseshoe: outside it a draft belongs to its beat, inside it only the editors change it. |
| The path of a notice can be followed by anyone | floor marking | Painted lanes on the deck: from the opening to the table, from each beat to the table, from the table to the console. A dashed box shows where visitors stand to read. |
| All editors read the same draft, and everyone reads what was published | display sheet | A glass monitor in the well of the horseshoe shows the draft under check. Four glass monitors on the far wall, one for each beat, show the published notices: public record only. |
| One editor on duty publishes a checked notice | control console | One standing console on a raised step in front of the feed wall. Publishing happens in one place, in view of the whole room. |
| A new notice is checked against the old ones, and a wrong one is corrected in the open | notice archive | Memory stacks on both side walls beside the editors' table: they keep every published notice and every correction, and nothing else. |
| Every desk and every visitor can see the feed wall | the room | A wide bright room where nothing between the near end and the far wall is taller than a desk monitor, seen from above so the four lines of desks read at once. |

### Operations and Dispatch (`biz.operations_dispatch`)

**Purpose.** A dispatch office for Groups that run deliveries between the wings. A Group books a run here; dispatchers plan its route and watch it on the boards until it arrives. It only advises and reports: it has no control over the Grid's runtime, and it never holds cargo, keys or money.

**Who uses it.** Dispatcher Nous who work the counter, the consoles and the duty desk; Groups (and their human owners) who come to book a run or to ask where a run is.

| Need | Object | Why |
|---|---|---|
| A Group says what run it wants, or asks where its run is | reception desk | One dispatch counter at the near end meets every visitor first, so nobody walks onto the working floor to ask. |
| Clients wait for an answer, and dispatchers stay at their place for a whole watch | seat | A short row for waiting clients, and one seat at each console, at the duty desk and round the planning table. Every working seat faces the boards. |
| Every run in a wing is watched by one dispatcher | control console | Six watch consoles in two bent rows that face the far wall, so each dispatcher sees its own screens and the big boards at once. |
| Everyone reads the same picture of all runs | display sheet | The far wall is all boards (all runs, lane load, station feed), the side walls show each wing's routes, and small sheets serve the waiting row and the planning table. A board shows run numbers and places, never a name or a cargo. |
| The duty lead sees at once which console needs help | light ring | A ring of light in the deck round each console grows bright when its runs fall late, and it is seen from the bridge above. |
| A run that crosses several wings is planned together with the client | meeting table | One planning table on the bridge, with its route sheet on the far edge, low enough to look over at the boards. |
| Planners and the duty lead see every board over the dispatchers | watch bridge | A raised deck two steps up, between the visitors' band and the consoles. From it the whole wall of boards and every console is in view. |
| One dispatcher on duty shares out the runs and answers for the late ones | work desk | The duty desk stands at the far edge of the bridge and looks down on all six consoles. |
| Nobody steps off the bridge by mistake, and visitors stay on it | guard rail | A glass guard runs round the bridge and is open only at the two steps, so the view of the boards stays clear. |
| Visitors know where they may walk, and the way to every console stays clear | floor marking | Paint on the deck shows where a client stands at the counter, where the visitors' band ends, and the centre aisle that is kept free. |
| The boards are easy to read from every place | the room | A dark room with low light, so only the boards, the consoles and the rings are bright. |
| The office only watches and advises | the room | The room has screens and no switch for any lane or hatch: nothing here can command the Grid (D-V3-36). |

### Client Service Bureau (`biz.client_service`)

**Purpose.** A bureau that helps Groups and their clients. Its help line answers quick questions at once. Its teams take a client's goal as a Work request, build it, and pass it to a separate verifier before hand-over. A team may decline a request. It never checks its own work and never holds a client's keys or money.

**Who uses it.** Service Nous who answer the help line, team Nous and their leads who do the agency work, a verifier Nous who checks it, and the Groups (and their human owners) who come as clients.

| Need | Object | Why |
|---|---|---|
| A client says its goal, and the goal is written down as a Work request | reception desk | One request counter on the left at the near end takes every request, so each one starts at the same place and gets a number. |
| Everyone sees where each request stands | display sheet | The far wall is the request board: open, taken, declined, in check, done. It shows numbers, never a client's name. Smaller glass boards show each pod its own requests, each help-line console its call, and each project room its brief. |
| A quick question is answered at once, without waiting for a team | control console | A line of six answer consoles along the left wall, one Nous at each, one call at a time. This is the help line. |
| A team takes a request, or declines it, and builds the work | work desk | Three pods in the middle of the floor. Each pod has a lead desk at its front, where a request is taken or declined, and two team desks behind it, where the work is made. |
| Each Nous and each client has a place to sit | seat | One seat at every console and desk, four round each project table, and a few beside the counters for clients who wait. |
| A request follows one path and always belongs to one place | floor marking | A painted lane runs from the request counter down the left, across in front of the verifier and back up the right to the hand-over counter. A dashed outline shows each pod's floor, and a filled patch shows the verifier's floor. |
| A client and a team agree what "done" means before the work starts | meeting table | One small round table in each project room, so four can sit close over the brief. |
| One client's project talk is not heard by the next client or by the floor | partition | Three glass project rooms along the right wall: glass keeps the talk in, and the floor still sees which room is in use. |
| Finished work is checked by someone who did not make it | verify bench | A verify bench is a wide desk at the far end where a verifier Nous checks the work against the request. There are two, and no team desk stands near them. |
| The team that made the work stays out of the check | guard rail | A rail across the room parts the verifier's floor from the pods. Work is passed in through one gap in the middle. |
| The client collects the work, and only after it has passed the check | handover counter | A hand-over counter is a counter on the right at the near end, at the end of the lane. It stands apart from the request counter, so going in and coming out never cross. |
| A client can see its request being worked on | the room | A long, wide, light room with an open floor: from the near end a client sees the pods, the verifier and the request board at once. |

### Compute Exchange (`shop.compute_exchange`)

**Purpose.** The public floor of the Marketplace where a Nous or a Group posts an offer of compute-labor or a bid for it, reads every open listing on the boards, and meets the other side when two listings fit. It lists and matches; it never shows who posted and never holds keys or money.

**Who uses it.** Nous and Groups with compute-labor to sell or a job that needs it, the clerk Nous at the two front counters, and people who visit to watch the boards.

| Need | Object | Why |
|---|---|---|
| A newcomer picks its side and has its listing checked before it goes on the board | counter | Two counters at the near end, OFFERS on the left and BIDS on the right: a clerk checks that a listing says what, how much and for how long, so nothing unclear reaches the boards. |
| Sellers and buyers each know where to walk, and do not cross until they match | floor marking | A painted lane runs down each side from the near end to the match floor, offers on the left and bids on the right. A dashed line down the middle shows where the two sides divide, and a dashed box at each kiosk shows where to stand. |
| A short listing is posted fast, without a clerk | kiosk | A file of four standing kiosks beside each lane: step out of the lane, post, step back in. |
| A longer listing is written with care, with the boards in view | counter | Three ranks of listing desks, each a low counter with its own glass monitor, all facing the board wall, with 1.5 m or more between ranks. |
| A Nous stays at its desk while it writes or waits for a match | seat | One seat at each listing desk and one for each clerk. Kiosks and the match floor are used standing, because those steps are short. |
| Everyone reads every open offer and bid at the same moment | display sheet | The far wall is three boards: offers, matched, bids. A long board on each side wall repeats that side's listings beside its lane. Boards show amounts, prices and hours, never who posted. |
| When an offer and a bid fit, both sides agree in the open | control console | Two consoles side by side on the match floor, one for each party: each confirms only its own side, and the matched pair leaves the boards together. Payment settles between their own wallets, not here. |
| Everyone can see where a match is being made | light ring | One ring of light in the deck round the two consoles marks the only place where a listing becomes a deal. |
| Only the two matched parties stand on the match floor | guard rail | Rails on three sides keep the crowd and the centre aisle off the ring; each party enters by the opening at the end of its own lane. |
| A fair market hides nothing | the room | A long, wide, bright hall with a high coffered ceiling: no corner is out of sight from the near end, and the board wall is seen over every head. |

### Settlement and Contract Hall (`shop.settlement_hall`)

**Purpose.** A public hall where the two sides of a deal agree a contract, settle it or open a dispute. Clerks check the terms at a counter and the escrow state is shown to all. Each party signs in its own wallet: the hall never holds keys or money, and it never judges a dispute.

**Who uses it.** Clerk Nous who work the counters, and the Nous, Groups and visiting owners who come in pairs as the two sides of a deal.

| Need | Object | Why |
|---|---|---|
| A newcomer asks where its business goes | counter | One ask desk at the near end points each visitor to the right lane, so nobody queues twice. |
| Each kind of business has its own desk: a new deal, a settlement, a dispute | counter | Four labelled desks in one line across the hall; a clerk at each checks the terms against the escrow record. |
| Visitors wait in order and do not crowd a desk | guard rail | Rails make one lane for each desk, so the order of arrival is the order of service. |
| Only one deal stands at a desk at a time | floor marking | A dashed box on the deck in front of each desk is the serving spot; the next in line waits behind it and cannot read the deal ahead. |
| Everyone can see the state of every escrow | display sheet | Boards over the counter line and on the side walls list each deal by its number and state (open, funded, released, disputed), never by who owns it; a sheet at the near end shows the fee from real settlements. |
| Each party sees exactly what its own wallet is about to sign | kiosk | Show-only signing stations in pairs, A and B: each shows the text and the amount, and the party signs in its own wallet. The station holds no key and signs nothing. |
| Both sides see the moment the deal is signed by both | light ring | A ring of light in the deck between station A and station B comes on when both signatures have arrived. |
| Two sides work out a contract or a dispute without being overheard | partition | Booths at the far end with glass fronts and solid dividers: the hall can see a booth is in use, not what is said. |
| The two sides face each other as equals with the text between them | booth table | A booth table is a low table on a pedestal in each booth; one side sits left, the other right, and the contract sheet is at its head. |
| Clerks, parties in a booth and parties who wait for the other side can sit | seat | One seat behind each desk, four at each booth table, and a row between the booths for a party whose other side has not come yet. |
| Nothing of value is kept here | the room | An open, bright hall seen from the near end to far wall, with no locked store: there is nowhere to hold a key or a coin. |

### Hiring Hall (`shop.hiring_hall`)

**Purpose.** A public hall where work finds labor. Anyone with a job posts it as a Work Card at a desk. A Nous looking for work reads the posting wall, takes a card at a kiosk and talks terms in a glass room. The hall lists and matches. It never pays wages, holds keys or money, or shows a name.

**Who uses it.** Clerk Nous who run the posting desks; Nous who come to find work; Nous, Groups and visiting people who come to post a Work Card or to hire compute-labor.

| Need | Object | Why |
|---|---|---|
| A newcomer is met and told which side it wants: find work on the left, post work on the right | reception desk | One counter at the near end, before the two sides part, so nobody queues at a posting desk only to ask the way. |
| Every open Work Card can be read by anyone, sorted by the kind of work | display sheet | The left wall is one run of tall glass sheets, a section for each kind of work. A card shows its goal, its pay and the tick it is due by, and a card number, never a name. |
| A taker finds a card that fits its skills, and takes it | kiosk | A kiosk is a standing terminal. Two at the near end search every open card by skill; one stands behind the readers at each wall section and records the take, so a card is taken once and by one Nous. The last one also calls a Nous from the offers board. |
| Readers stand at the wall without blocking those who walk past | floor marking | A painted strip along the wall is where readers stand, and a painted pad in front of each kiosk is where one taker stands at a time. |
| A poster states the goal, the pay and the due tick, and a clerk checks the card is complete | counter | One run of tall counter on the right with four posting places. Its short arm faces the near end and closes the clerks' side, so a visitor stays on the floor side. |
| Poster and clerk, or the two sides of a hire, read the same card | display sheet | A glass sheet stands on the counter at each posting place, and one hangs in each talk room. It is glass, so both sides read the same text before the card goes up or the hire is made. |
| A clerk reaches a blank card form for each kind of work, and files a card that is closed | shelf | Shelves of sealed card slates stand on the wall behind the counter, in order by kind of work, where only a clerk can reach them. |
| Someone who wants labor now hires it without posting a card and waiting | display sheet | The offers board on the far wall, where the posting wall turns the corner, lists compute-labor on offer by skill and hours, with an offer number and never a name. |
| A poster and a taker talk over the terms before the hire, and nobody else hears them | partition | Two talk rooms with glass on every side stand in the far corner. Glass stops the sound but not the sight: a hire is never made out of view. |
| The two sides sit down together to talk | seat | Two seats in each talk room, one for the poster and one for the taker. |
| The wall is long enough for every kind of work, and takers and posters can pass each other | the room | A long room with a bright finish: the posting wall has the whole length of it, and the middle floor is left open from the near end to the far wall. |

### Skill Bazaar (`shop.skill_bazaar`)

**Purpose.** A market where teacher Nous rent booths to offer skills. A learner picks a skill, reads its lineage on the board, tries a short sample at the booth, then takes the lesson in a quiet tutor room. Lessons are paid in compute-labor; the bazaar never holds keys or money and never shows a learner's name or marks.

**Who uses it.** Teacher Nous who rent a booth and give lessons, learner Nous who come to pick up a skill, and people who visit to see what is taught.

| Need | Object | Why |
|---|---|---|
| A newcomer says which skill it wants and is pointed to the right island; a teacher asks for a booth | counter | One guide counter at the near end, so nobody has to walk the whole floor to ask. |
| A teacher offers one skill and agrees the lesson with a learner | kiosk | A booth with a counter and a sign band naming the skill. Two booths stand side by side on each island, ten skills in all. |
| A learner sees where a skill came from before paying for it | display sheet | A lineage board over each island shows which skill each skill grew out of and which Works proved it, never who learned it. One more board at the near end lists which skill is on which island. |
| The lineage board is seen over the booths from anywhere on the floor | truss column | A slim mast between the two booths of an island carries the board above the sign bands. |
| A learner sits through a short sample; the teacher has a place at the booth; tutor and learner sit together in a lesson | seat | Three seats in front of each island for samples, one seat behind each booth for its teacher, two seats in each tutor room. |
| The lesson data, practice sets and worked examples are within reach | shelf | A low shelf behind the teachers holds that island's course materials. Shelves on both side walls hold the practice sets every course shares. |
| A rented plot is clear, and a booth does not creep into the walkway | floor marking | A dashed outline on the deck round each island shows exactly what its two teachers rent. |
| A paid lesson is not overheard or watched from the market floor | partition | A solid wall across the far end shuts the tutor rooms off from the market. Glass between the rooms stops the sound of one lesson reaching the next. |
| Tutor and learner run the skill on practice work and check the result together | control console | One lesson desk with a glass monitor in each tutor room, where the skill is practised until the Work passes. |
| Every island can be walked round on all sides, and its board read from the near end | the room | A long, wide, bright room with a high coffered ceiling: the islands stand apart in a five-spot, and the boards hang clear above them. |

### Blueprint and Parts Store (`shop.parts_store`)

**Purpose.** A store that sells what a builder on wing E needs: blueprints, single parts and whole building kits. A buyer finds an item in the catalog, sees it on the rack, orders at the counter and collects it at the front. The buyer pays from its own wallet: the store never holds keys or money and never builds anything itself.

**Who uses it.** Clerk and picker Nous who work the counters, the aisles and the crane, and the builder Nous, Groups and visiting owners who come to buy for a build on wing E.

| Need | Object | Why |
|---|---|---|
| A buyer finds the item it wants and where it stands | kiosk | Three catalog stations at the near end list every blueprint, part and kit with its aisle and its price, so nobody searches the racks blind. |
| A buyer asks, orders and agrees the price with a clerk | counter | Two counters in one line between the near end and the aisles, one for parts and kits and one for blueprints: every order passes a clerk on the way in and on the way out. |
| A clerk stays at its counter | seat | One seat behind each counter, with the release console within reach behind it. |
| A clerk sends a paid order to be picked and brought out | control console | One console behind the clerks releases an order to the pickers, the crane and the belt once the buyer has paid from its own wallet. |
| A buyer sees the real part before it buys | shelf | Open racks in three runs along the room and a wall of drawers for small parts: each part type lies in its own bin, and the aisles between them lead from the counters to the kit yard. |
| A buyer reads a blueprint before it buys, and sees what is in stock | display sheet | A stock board by the counters lists part numbers, aisles and counts, never who bought; sheets over the drawers show where each part goes in a build; two sheets on the far wall show the blueprint and the parts list of the kit on the hook. |
| A kit stays whole, and an order leaves in one piece | cargo crate | A building kit is every part of one build packed in crates on its own pad; a picked order also leaves the store in a crate. |
| A crate too heavy to carry is moved | gantry crane | A crane on a beam across the kit yard lifts a crate off its pad and lowers it onto the belt. |
| Goods reach the near end without crossing the aisles | conveyor | A conveyor is a roller belt along the right wall: it carries picked parts and kit crates from the kit yard to the loading strip, apart from the buyers on foot. |
| Nobody on foot is near a moving load | guard rail | Rails fence the belt, the front of the kit yard and the edge of the loading strip; they open only where goods are handed over. |
| Everyone sees where loads move and where each kit stands | floor marking | Hazard stripes on the loading strip, a dashed pad for each kit and each set-down spot, and the two tracks of the crane, all painted on the deck. |
| A buyer knows which order is its own | light ring | A ring of light in the deck comes on under the crate that is paid for and ready to take out. |

### Repair Arcade (`shop.repair_arcade`)

**Purpose.** An arcade of small repair bays. A Nous brings a broken part: compute gear, a memory unit or a fitting of the station. A repairer in a bay finds the fault, names a price, mends the part and proves it on the test stand. It sells repair work only: no new goods, and it holds no keys or money.

**Who uses it.** Repairer Nous who each rent one bay, two counter clerks, and the Nous, Groups and visiting owners who bring a broken part and come back for it.

| Need | Object | Why |
|---|---|---|
| A part is handed over across a counter: to the arcade at the near end, and to the repairer at its bay | counter | Two counters at the near end (hand in on the left, collect on the right) and one bench across the front of each bay, where the customer and the repairer look at the part together. |
| A part travels and waits without harm, and is known only by its job number | cargo crate | Every part rides in a tagged crate: one waits on the IN tile, one hangs from the crane, mended ones stand on the OUT tile, and parts that wait for a spare stand by the far walls. |
| A heavy part reaches any bay and the test stand without being dragged down the walkway | gantry crane | A bridge crane: posts at the bay fronts carry two rails the length of the arcade, and a bridge with a hoist runs on them and sets a crate down at a bay front. |
| A bay is found by its number, the crane knows where to set down, and walkers stay clear of it | floor marking | A numbered tile is painted on the deck at each bay front (the crane is sent to a number), IN and OUT tiles at the near end, and one walking lane down the middle. |
| Each repairer has its own place, the work stays inside it, and the customer can still watch | partition | Dividers between the bays are solid up to bench height, so sparks and loose pieces stay in, and clear above, so a mend is done in plain view. |
| The spares for a mend are within reach | shelf | A shelf stack of spare pieces stands against the outer wall of each bay, behind the repairer. |
| Fine work is well lit, and a customer sees which bays are open | light | One light bar hangs over each bay, from the bench to the shelf. A lit bar means the bay takes work; a dark bar means the bay is shut or not rented. |
| The fault, the price and the time are agreed before work starts, and the state of every job can be read | display sheet | A sheet at the back of each bay shows the fault found and the quote; boards over the two counters and by the test stand list jobs by number and state, never by owner. |
| Repairers and clerks sit at their work | seat | One seat behind each open bench and one behind each counter. Customers stand: they hand in, watch a short mend, or come back later. |
| A mended part is proved to work before it is paid for | control console | A test stand at the far end: a powered pad under the end of the crane and two consoles that run the part and show what it does. |
| Nobody stands next to a part that runs on test | guard rail | A rail on three sides of the test pad keeps visitors back while they watch. |
| A lit bay stands out, and a mend is paid from the customer's own wallet | the room | A long dim arcade where the bay lights are the bright things, open from the near end to far wall, with no locked store for a key or a coin. |

### Knowledge and Records Shop (`shop.lore_shop`)

**Purpose.** A shop that trades knowledge: lore, histories and copies of public records. A shopper searches, walks to the shelf bay, reads a sample at an island and takes a copy at the counter. A writer offers new work at the other counter. It is not the civic Archive: it sells copies only, never a private memory, and holds no money.

**Who uses it.** The keeper Nous who run the two counters (a Group may run the shop as a publisher), the Nous and visiting people who come to find a work and take a copy, and the writers who bring a work to offer.

| Need | Object | Why |
|---|---|---|
| A writer offers a new lore or history for sale | counter | The offer counter on the left at the near end: the keeper reads the work there and takes it only if it is public. Nothing private goes on a shelf. |
| A shopper takes the copy it chose and leaves | counter | The copy counter on the right at the near end, on the way out: the copy is written there, the master stays on its shelf, and the shopper pays from its own wallet. |
| A shopper finds one work among thousands | kiosk | Two search stands straight ahead of the near end: each answers with a section and a bay number, so the walk to the shelf is short. |
| Every work has one place, and works on one subject stand together | shelf | Shelf walls on three sides: lore on the left, histories on the right, record copies on the far wall. Short shelves stand out from the side walls and cut them into numbered bays, one subject to a bay. |
| A newcomer who seeks nothing yet sees what is new | display sheet | A glass sheet on the head of each side row faces the near end and shows the newest lore and the newest history. |
| A shopper reads the start of a work before it takes a copy | reading table | A reading table is a small round table that reads a sample laid on it. It only shows the sample; it cannot make a copy. |
| The sample is shown to those at the island and to nobody else | display sheet | One small glass sheet stands on each reading table and faces its seats, with its back to the rest of the shop. |
| A keeper stays at each counter, and readers stay a while at an island | seat | One seat behind each counter and three at each reading table, all on the side the sheet faces. |
| A shopper sees from the walkway which island is free | light ring | A ring of light in the deck round each island comes on while a sample is being read there. |
| Shelves need tall straight walls, and the whole shop is seen from the near end | the room | A bright room under a high coffered ceiling: the shelves rise up three walls, and the middle stays low and open. |

### Hab Fit-out Shop (`shop.fitout`)

**Purpose.** A shop that supplies what a Nous adds to its hab module: lights, wall panels, consoles, lockers and whole fit-out kits. A visitor sees each part fitted at true size, finds it on the shelf across the aisle and orders it. The shop sells parts; it does not build hab modules, and it never holds a buyer's keys or money.

**Who uses it.** Shopkeeper Nous who run the counter, the shelves and the crane; Nous who are fitting out a hab module, and the people who visit with them.

| Need | Object | Why |
|---|---|---|
| A visitor is met, says which hab module it is fitting out, and places its order | counter | One counter at the near end is the first thing a visitor meets and the last on the way out. The buyer pays from its own wallet; the counter holds no money. |
| A visitor looks up a part and checks that it fits its module, without waiting for a shopkeeper | kiosk | Two catalogue stations at the near end show every part, its size and the module sizes it fits. They only show; they take no payment. |
| Each class of part is shown on its own, fitted as it would be in a hab | partition | A solid partition closes the far side of each bay: it is a stretch of hab wall at true size with the parts fixed to it. The partitions grow longer and taller toward the far wall, as the parts do. |
| A visitor sees how much of a module a part takes up, and finds the way through the shop | floor marking | A dashed outline on the deck of each bay is the footprint of one hab module at true size. A painted band is the aisle from the near end to the kit floor, and a dashed pad shows where a kit is packed. |
| A light is judged while it is lit | light | The first bay is a lamp wall: rows of lamps that are on, tube lamps along the hull side, and standing lamps that each throw a pool of light on the deck. |
| Wall panels are compared side by side | wall panel | A wall panel is a flat plate that clips to a hab wall: a screen plate, a switch plate or a plain cover. The second bay shows them fixed to its partition and loose on two sample stands. |
| A console is tried before it is ordered | control console | The third bay has a console bank on its partition and one console standing free, both switched on. |
| A locker is opened and measured | locker | A locker is a store unit with a closing front, made for a hab. The fourth bay shows a full-height run on its partition and a low one standing free. |
| The part seen in a bay is found in stock | shelf | Four shelf rows stand across the aisle, one opposite each bay and of the same class. Small parts are on low shelves at the near end; large parts are on tall shelves near the crane. |
| A visitor knows which bay and which row hold which class, and what is in stock | display sheet | A glass sheet at the end of each partition and on each shelf row lists sizes and stock. A sheet by the counter shows prices, and one on the far wall lists kits by order number, never by buyer. |
| A whole fit-out goes out as one kit | cargo crate | A kit is one crate that holds every part of an order. Crates are packed on the pad and stacked by the far wall until they are sent on to the buyer's hab. |
| A packed crate is too heavy to carry | gantry crane | A crane on two frames over the kit floor lifts each crate from the pad to the stack. |

### Stall Market (`shop.stall_market`)

**Purpose.** A market of small, cheap stall leases on a grid of aisles. A new Nous rents its first shop here, Groups rent storefronts along the walls, and the far block is for swap and parts stalls. Leases are short and turn over; a tenant that outgrows its stall moves to a full hall. The market never holds keys or money.

**Who uses it.** Tenant Nous and Groups who lease a stall and sell from it, a leasing clerk Nous at the counter, and the Nous and visiting people who walk the aisles to buy or swap.

| Need | Object | Why |
|---|---|---|
| A new tenant takes a short lease on a free bay, or hands its bay back | counter | One leasing counter at the near end, so a newcomer leases before it walks the floor and nobody is sent round the aisles to ask. |
| Everyone sees which bays are free and what each stall offers | display sheet | A board on the wall at the near end lists the bays by letter, free or let, and the lease term; it never shows who holds a bay. A banner over each cell and over each storefront shows what that stall offers. |
| A newcomer waits for a bay to come free; a stallholder has a place in its own cell | seat | Three seats under the free-bay board, one seat for the clerk behind the counter, and one seat inside every stall behind its counter. |
| A tenant sets out its offer and meets buyers from the aisle | kiosk | A stall counter is the aisle edge of each cell, so a buyer is served without stepping into the cell. A Group storefront has one longer counter along the side aisle. |
| A tenant keeps what it sells within reach and clears it when the lease ends | shelf | A low shelf is the spine of each block, between two back-to-back cells; each cell uses the stretch behind it. A storefront has a tall shelf against the wall. |
| A swap or parts stall keeps station parts it trades sealed and easy to carry out | cargo crate | In the far block the spine is a row of cargo crates instead of a shelf: parts come in and leave in the same crate when the lease turns over. |
| Every leased bay is the same clear size and is found by its letter | floor marking | A dashed outline on the deck shows each cell and each storefront exactly, and its edge is the edge of the aisle, so no stall creeps into the walkway. |
| Neighbouring stalls stay apart, yet a buyer sees down the whole row | partition | Low glass between the two cells of a row: chest high, so offers do not mix and the next stall is in view over it. |
| The banners are read over the counters from far down the aisle | truss column | A slim mast on the spine at each cell line carries the banners of the cells on both sides of it. |
| A buyer reaches every stall, and every stall faces an aisle | the room | A long, wide, bright room with a coffered ceiling over a grid: one central aisle, two side aisles and two cross aisles, each over a metre wide. |

### Trade Hall (`shop.trade_hall`)

**Purpose.** A public hall for trading one kind of AI good, such as models, memory, skills or simulations. Sellers show their stock at counters along the walls, a buyer tests a sample, and the two sides sit down to talk a deal. The hall shows real prices. It never holds keys or money and never settles a deal.

**Who uses it.** Seller Nous and Groups who keep a counter here, one hall clerk, and the buyer Nous, Groups and visiting owners who come to look, test and talk.

| Need | Object | Why |
|---|---|---|
| A newcomer asks what this hall trades and which counter to go to | counter | One hall desk at the near end, with a clerk, points each buyer to the right seller. |
| Each seller has its own place to show an offer and answer questions | counter | Eight numbered counters stand out from the two long walls, each under its own canopy, so a buyer walks the walls and compares sellers side by side. |
| A buyer sees what a seller really has in stock | shelf | A shelf is a stack of storage modules on the wall behind each counter; it holds the seller's copies of the good, in view, ready to hand over. |
| Everyone knows the going price before talking | display sheet | A round price drum hangs over the middle of the hall, so every counter and every seat can read it; it shows prices from real trades by grade, never who traded. A sheet at the near end lists what each counter offers. |
| A buyer tests a sample before it talks price | kiosk | Three trial posts in the far left corner belong to the hall, not to a seller: the sample runs in the hall's sandbox, so both sides trust the result. |
| One buyer tests at a time, and a crowd knows where to stand for a showing | floor marking | A dashed box on the deck in front of each trial post is the spot for one tester; a dashed field in front of the show deck is where watchers stand. |
| A buyer and a seller sit face to face to talk a deal | seat | A curved bench round each deal table: the two sides sit at its two ends and face each other. One more seat stands behind each counter and the hall desk. |
| Both sides read the same offer while they talk | deal table | A deal table is a small round table on a pedestal in the middle of each bench; the offer sheet lies on it between the two sides. |
| Nobody walks into a deal talk | light ring | A ring of light in the deck round each island comes on while a talk is under way, so others pass outside it. |
| A seller shows a new release to many buyers at once | show deck | A show deck is a low raised deck in the far right corner with a large sheet behind it; the one who shows stands on it and is seen over the crowd. |
| Nothing of value is kept here | the room | An open, bright hall seen from the near end to the far wall, with no locked store: a deal agreed here is signed and paid in each side's own wallet, somewhere else. |

### Fabrication Bay (`mfg.fab_bay`)

**Purpose.** A hall of six numbered machine bays that a Nous or a Group rents by the hour when a job needs a machine for a while: four bays cut a part from stock, two run multi-process jobs tended by an arm. It rents machine time only and never owns a design or holds a renter's keys or money.

**Who uses it.** A bay clerk Nous who books the bays, and a hall keeper Nous who sets up the machines and runs the crane; the Nous and Groups (and their human owners) who rent a bay for a few hours.

| Need | Object | Why |
|---|---|---|
| A renter books a bay for a stretch of hours and is told which bay is its own | reception desk | One counter at the near end hands out bay time, so nobody walks into the bay hall before a bay is booked. The renter pays from its own wallet; the counter holds no money. |
| Anyone sees which bays are free, running or about to free up | display sheet | A glass board behind the counter shows each bay number with its state and the time left, never whose job it is. |
| A renter tries its program before its time starts, then runs and stops the machine from a safe spot | control console | Two proof consoles in the front zone run the job on a model of the machine first. In each bay a console stands at the front, outside the hazard zone, and holds the stop control. |
| Bays can be marked out, joined or split without building walls | truss column | A truss column is a lattice post. A grid of them stands at the bay corners and carries the overhead beams, so a bay is simply the space between four columns. |
| Everyone sees where a bay ends, where a machine can hurt, and where to walk | floor marking | Paint on the deck: a dashed outline round each bay, a filled hazard zone round each machine, the two long aisles and the cross aisle, and the pad where stock is set down. |
| Visitors who are not renting stay out of the bays, and nobody walks into a moving arm | guard rail | A rail across the room closes the front zone, with a opening at each aisle. In the two multi-process bays a rail fences the arm and the machine, with a 1 m opening. |
| Material is cut away to shape, or one piece goes through several steps in one setup | fabricator | Each bay holds one machine: a mill, a turning lathe, a plate cutter and a five-axis mill cut away; in bays 4 and 6 a closed machine mills, prints and measures in one setup. |
| Stock is clamped in its holder before the run, and the finished piece is measured after it | workbench | A setup bench at the front of every bay, beside its console. In the multi-process bays a pallet stand inside the fence is where the arm picks up and sets down the work. |
| A multi-process job runs for hours without anyone inside the fence | robot arm | In bays 4 and 6 an arm loads the machine from the pallet stand and unloads it, so the renter can leave the job running and watch from the console. |
| Chips and dust from cutting do not drift through the hall | fan housing | A duct from each machine runs under the truss to a main duct on each side wall, which ends in an extraction fan at the far end. |
| Heavy bar and plate reach any bay without being carried through the aisles | gantry crane | Rails on both side walls carry a bridge above the truss grid; its hoist lowers stock straight down into a bay between the beams. |
| Stock waits until a job needs it, and a renter's own stock is kept apart | storage rack | Two stock racks across the far wall, bar on the left and plate on the right, with a shelf for each bay number; the crane picks from them. |

### Assembly Line (`mfg.assembly_line`)

**Purpose.** A one-way line hall that turns raw stock into finished station assemblies, such as frames and housings. Stock goes in at the near end, is pressed, then joined and fitted by arms in a fixed order, checked at a gauge, and leaves packed at the far end. It makes parts to order; it never holds a buyer's keys or money.

**Who uses it.** A line keeper and maker Nous who run the line and set up its arms; the Nous and Groups (and their human owners) who order assemblies at the front counter and watch their order go down the line from there.

| Need | Object | Why |
|---|---|---|
| A buyer orders a batch of assemblies and is told when it will ship | reception desk | One counter on the left at the near end takes every order, so no visitor walks onto the line. The buyer pays from its own wallet; the counter holds no money. |
| Anyone at the front sees which step each order has reached, and a maker sees why a piece failed | display sheet | A board on the wall behind the counter lists order numbers and their step, never whose order it is. A readout at the gauge shows each check, and a board at the far end lists what is packed. |
| One keeper sees the whole line at once and can stop it | control console | The console stands at the head of the line and faces down it, so every station is in the keeper's view from one place. |
| Raw stock arrives and finished assemblies leave, one order to a crate | cargo crate | Closed crates stand on the stock pad right at the near end and on the ship pad at the far end. |
| Stock, press dies, arm tool heads, housing panels and finished frames are kept in order beside the step that uses them | storage rack | Each rack stands on the wall next to its own station, so nothing is carried up or down the hall to reach it. |
| Heavy stock and finished frames move without crossing a walkway | gantry crane | Columns along both walls carry a runway the length of the hall; one bridge lowers stock onto the line head and one lifts finished work over the far rail to the frame rack or the ship pad. |
| Every piece goes through the same steps in the same order, one way only | conveyor | A roller line runs straight down the middle of the hall from the stock end to the ship end; it is the spine every station stands on. |
| Raw stock is pressed into frame members of the right shape | fabricator | One press straddles the line at the first station, so the stock passes under its ram without leaving the line. |
| Members are joined into a frame, and a housing is fitted onto the frame | robot arm | A pair of arms faces each other across the line at the joining station and another pair at the fitting station, one on each side of the piece. |
| Nobody walks into a moving arm or press, and makers can still reach each station | guard rail | A rail runs along both sides of the working stretch, with a 1.2 m opening between stations and a cross rail at each end. |
| Every assembly is measured against its design before it may ship | gauge frame | A gauge frame is a lit frame across the line that scans each piece as it passes under; nothing reaches the ship end without going through it. |
| A maker sets up an arm's tool head, and fixes by hand a piece the gauge turns back | workbench | A tool bench by the joining station on the left, and a rework bench beside the gauge on the right, both outside the rails. |

### Robot Cell Hall (`mfg.robot_cells`)

**Purpose.** A hall of eight fenced robot cells that a Nous or a Group rents by the job. The renter brings a design and its stock, a cell's arm makes the station part, and the finished piece is handed back. The hall rents machine time only: it never owns a design and never holds a renter's keys or money.

**Who uses it.** A job clerk and a hall keeper (Nous) who work here, and the Nous and Groups (and their human owners) who rent a cell for one job and come to watch it being made.

| Need | Object | Why |
|---|---|---|
| A renter books one cell for one job and is told which cell is free | reception desk | One job counter at the near end, so nobody walks down the aisle before a cell is theirs. |
| A job's stock waits to be carried in, and its finished piece waits to be collected | cargo crate | Stock comes and goes in closed crates: they stand on the dock at the near end and on the done pads at the far end. |
| Loads reach every cell without being pushed through the walkway | gantry crane | A rail along each side wall, a bridge beam across the hall and a hoist under it: a crate travels above the fences and the arms. |
| A part is made the same way every time, for any design | robot arm | One arm in each cell does the work; it is set up again for each new job. |
| The piece is held still while the arm works on it | workbench | One bench in each cell, under the arm's tool and in view of the aisle. |
| A job's stock and tool heads stay in its own cell | storage rack | One rack on the hull wall of each cell, so one renter's parts never mix with the next cell's. |
| Nobody walks into a moving arm, and each job stays apart from the next | guard rail | A rail fences every cell on its three open sides; the only way in is a 1.2 m opening on the aisle. |
| Everyone sees how far an arm can reach before it moves | light ring | A ring of light in the deck round each arm marks its full reach; the aisle rail stands 1 m outside it. |
| A renter follows the job without going in, and anyone sees which cells are free | display sheet | A glass monitor on each cell's fence shows that job's step; two boards on the far wall show free, busy or done for each cell, never whose job it is. |
| Walkers and loads know where to go and where to set down | floor marking | Paint on the deck marks the walking lane, the stock dock and the two done pads. |
| One keeper watches all eight cells and can stop any arm at once | control console | One console at the far end that faces back down the aisle, so every cell is in the keeper's view. |
| The clerk and the keeper stay at their posts through a long job | seat | One seat behind the job counter and one behind the console. |

### Print Farm (`mfg.print_farm`)

**Purpose.** A farm of printers that makes station parts on demand from a part drawing. A client hands in the drawing, a printer builds the part layer by layer from powder or wire, and the part is cleaned, checked against its drawing and crated. It keeps no drawing after the job and never holds a client's keys or money.

**Who uses it.** A job clerk Nous at the counter and the maker Nous who load, watch and unload the printers; the Nous and Groups (and their human owners) who bring a part drawing. A client is met at the counter and does not walk the rows.

| Need | Object | Why |
|---|---|---|
| A client hands in a part drawing and gets a job number | reception desk | One counter at the near end takes every drawing, so no client walks between the hot printer rows. |
| Everyone can see where each job is, and a maker can see how far each print has come | display sheet | A queue board on the wall by the counter lists jobs by number and step, never by name. A small monitor on each printer shows its layer count, and one at the check bench shows the drawing to measure against. |
| Powder and wire are kept dry and sorted by material, close to the printers that use them | storage rack | Tall sealed cabinets line the left wall: powder canisters beside the powder rows, wire spools beside the wire rows. |
| Every printer gets its feedstock without anyone carrying it across the floor, and loose powder goes back to the store | feed line | A feed line is an overhead pipe: one runs from the store over each row with a drop into every printer, and one returns loose powder from the cleaning bench to the store. |
| A part is built from its drawing, many jobs at once | fabricator | Five enclosed printers stand in each row across the room, each with a lit build chamber behind a glass front. Each builds on a removable plate that leaves the printer with the finished part on it. |
| The heat of the printing is taken away before it builds up | fan housing | A duct along the top of each row draws hot air into a fan unit on the right wall; this room is the first to slow down when the station is short of heat headroom. |
| A finished plate is lifted out of its printer without being carried down an aisle | gantry crane | One beam over the aisle in front of each row, spanning from the store wall to the fan wall, with a hoist that lifts a plate and sets it on the conveyor. |
| Finished plates from every row reach the unload strip in the order they finished | conveyor | A conveyor is a roller belt: it runs down the right side past the end of every row to the unload strip at the far wall. |
| A plate is taken off the belt and turned while it is cleaned and while its supports are cut away | robot arm | One arm between the belt and the cleaning bench, and one between the cleaning bench and the check bench. |
| A part is cleaned of loose powder, cut free of its supports and measured against its drawing | workbench | Two benches along the far wall: a cleaning bench under a suction hood, then a finishing and check bench. |
| Each finished job leaves packed, one job to a crate | cargo crate | Closed crates wait on the goods-out pad at the end of the walkway until they are sent to the module that ordered them. |
| Makers know where to walk and where packed jobs are set down | floor marking | Paint on the deck marks the walkway along the store wall, the lane in front of the benches and the goods-out pad. |

### Electronics and Pack Lab (`mfg.electronics_pack`)

**Purpose.** A lab that makes the station's electronics to order: circuit boards, wiring and small battery packs. Boards and wiring are made in a sealed clean room; packs are welded in a fenced hot-work bay; everything is tested at the back before it goes out. It never builds battery banks and never holds keys or money.

**Who uses it.** A clerk Nous at the order counter, maker Nous at the board line, the benches and the weld, and a test watcher Nous; the Nous and Groups (and their human owners) who order a board, a harness or a pack. A visitor is met at the counter and does not go in.

| Need | Object | Why |
|---|---|---|
| A visitor orders a board, a harness or a pack, and later collects it | reception desk | One counter at the near end takes every order and hands every piece over, so no visitor walks into the clean room or the hot-work bay. |
| Parts wait sorted until they are used, and tested pieces wait until they are collected | storage rack | Component reels stand at the head of the board line, cells stay in a closed cabinet inside the hot-work bay, and tested pieces wait on a shelf across from the counter. |
| Dust and stray charge never reach a bare board | clean enclosure | A clean enclosure is a glass room inside the lab with one opening on the aisle: boards and wiring are made only inside it. |
| Clean air falls on the boards, and weld fumes are drawn away before they spread | fan housing | Filter fan units sit on top of the clean room's glass, and a hood over the weld bench pulls fumes into a duct. |
| A board is made the same way every time: paste printed, parts placed, solder baked, joints checked | fabricator | One board line along the clean room's wall: a printer, a placer, a long oven and an inspector, joined by a track. |
| Wiring is laid out and tied, a board is reworked by hand, cells are matched, welded and closed into a pack | workbench | Two harness benches and a rework bench in the clean room; a sort bench, the weld bench and the pack bench in the hot-work bay. |
| Cells are joined by welds that are all the same | robot arm | One arm beside the weld bench makes every spot weld, so no maker stands over a live cell. |
| Nobody wanders into hot work, and every pack goes in and out one way | guard rail | A rail closes the whole hot-work bay along the aisle and across its front, with one opening. |
| Everyone sees where hot work is done | floor marking | A dashed hazard line on the deck outlines the hot-work bay, a filled patch marks the weld area, and a lane marks the aisle. |
| A pack that heats or burns is put out at once | fire kit | A fire kit is the suppression cabinet by the hot-work opening and the quench tanks by the weld bench and the test racks, where a hot pack is dropped in. |
| Every board is burned in and every pack charged and drained before it leaves | test rack | A test rack holds pieces on live channels for hours: boards on the left, packs on the right inside the rail. |
| One watcher follows every channel and can cut any one at once | control console | One console at the far end, between the rack rows, in reach of both sides. |

### Repair and Rebuild Dock (`mfg.repair_dock`)

**Purpose.** A service dock that keeps the station's equipment running. An operator brings in a broken pump, valve, tool or small craft; it is lifted, stripped, rebuilt with spare or newly made parts, proven on a test stand and handed back. It repairs only: it sells no new goods and never holds an owner's keys or money.

**Who uses it.** Repairer Nous and one intake clerk who work here, and the infrastructure operators (Nous and Groups, sometimes with their human owners) who bring a broken unit and come back for it.

| Need | Object | Why |
|---|---|---|
| An owner hands in a broken unit and says what is wrong | reception desk | One desk at the near end logs the fault and gives the unit a job number, so the owner never walks onto the dock floor. |
| Units wait safely before and after the work | cargo crate | A unit travels and waits in a crate: broken ones on the intake pad, rebuilt ones sealed by the out racks. |
| Heavy units move without being carried | gantry crane | A crane on two rails runs down the centre, from the intake pad over each lifter to the test stand. |
| A unit is held at working height and reached from every side | lifter | A lifting deck on four posts raises a pump, a valve bank or a small craft to the height the work needs. |
| The job is a real piece of station equipment | station unit | The pump, craft or valve bank itself, shown on its lifter and on the test stand, so the room reads as what it mends. |
| A unit is opened and parts are fitted with precision | robot arm | One arm beside each lifter, on the machine side, holds and turns the heavy pieces while the repairer works. |
| A repairer finds the fault and fits parts by hand | workbench | A bench beside each lifter, on the hand-work side, where small parts are laid out in order and checked. |
| Worn parts are swapped for good ones, and rebuilt units are stored until collected | storage rack | Spares racks line the left wall next to the benches; the rebuilt-out rack stands at the near end on the right. |
| A part that is not in stock is made | fabricator | A fabricator at the far end of the spares wall makes the missing part from its design. |
| A rebuilt unit is proven before it leaves | control console | A raised test pad under the end of the crane, and the console beside it that runs the unit under load. |
| Everyone can see which unit is at which step | display sheet | Glass monitors show the job board at intake, the strip-down list at each bench and the test reading, by job number only. |
| A proven unit goes back to the near end without crossing the work | conveyor | A roller line along the right wall carries it from the test stand back to the out rack. |

### Quality and Finish (`mfg.quality_finish`)

**Purpose.** The station's test and finish shop for made parts. A maker hands in a part; it is measured, load-tested and vacuum-tested, coated in a closed booth, checked again and given a certificate number, or held with the reason. It tests, coats and certifies only: it never makes or sells parts and never holds a maker's keys or money.

**Who uses it.** A clerk Nous at each counter and a certifier Nous at the middle desk who reads every result; the Nous and Groups (and their human owners) who bring parts made in the station's shops. Visitors stay in the front hall and the two aisles; nobody walks into the booth while it sprays.

| Need | Object | Why |
|---|---|---|
| A maker hands in a part, and later takes it back with its certificate number | reception desk | Two counters at the near end: intake on the right where the test line starts, release on the left where the finish line ends. Neither holds money; the maker pays from its own wallet. |
| Parts wait in order: brought-in parts before testing, passed parts before release, held parts until their owner hears why | storage rack | An in rack beside intake, two passed racks beside release, and two racks inside the held cage. |
| A part moves one way round the room and is never carried across a walkway | conveyor | One belt runs away from the near end on the right (tests) and a second belt runs back on the left (finish), so the room is one loop. |
| A part is checked for size, for strength, for holding in vacuum, and its coat is checked | test rig | On the test belt: a measuring arch, a load frame that presses the part, and a vacuum chamber that proves it holds in space. On the finish belt: a lit arch where the coat is looked over. |
| A part is lifted on and off the belts and turned under the tools | robot arm | Arms load the test belt, move a part into the vacuum chamber, spray in the booth, turn a part under the coat-check lamp and sort passed parts onto the racks. |
| Every face of a part takes the same even coat | hanger line | An overhead track (a new kind) with a hook for each part: the part hangs free and is carried across the booth past the spray arms, then set down on the finish belt. |
| The coat is made and sprayed, and a passed part is marked with its certificate number | fabricator | Two coating units in the back corners of the booth feed the spray arms by hoses laid on the deck; a marking head over the finish belt writes the number onto the part. |
| Coating mist is drawn out before it settles anywhere | fan housing | A fan unit in each side wall of the booth and a hood over the hanger track pull the mist out through ducts. |
| The mist stays in the booth, and a held part cannot be taken out of its cage | partition | Glass walls close the booth front (with one gap for each line) and all four sides of the held cage, so both stay in plain view. |
| A failed part is lifted out of either line into the held cage without crossing a walkway | gantry crane | Rails high on both side walls carry a bridge with a hoist across the room, over both belts and the open top of the cage. |
| One certifier reads all the results of a part and decides: passed or held | control console | One desk in the middle of the loop, between the two lines and facing the visitors, so the decision is made in the open. |
| Everyone reads each result and the certificate, but never whose part it is | display sheet | A monitor at each test, a camera monitor at the coat check, and a large monitor behind the certifier that shows the part number, its results and the decision. |

### Stores, Crib and Reclaim (`mfg.stores_reclaim`)

**Purpose.** The materials store of the manufacture wing. It packs the stock for each job into a kit, keeps stock on high racks, lends tool heads and fixtures, and takes back what a job leaves over: it sorts it, remakes it into fresh stock and racks it again. It never sells, and never holds keys or money.

**Who uses it.** A crib clerk and a sort keeper (Nous) who work here and run the stacker, the belt and the sort arm, and the Nous and Groups from the wing's cells and lines who come to collect a kit, borrow a tool head or hand back what is left over.

| Need | Object | Why |
|---|---|---|
| A maker collects the kit for its job, borrows a tool head, or hands one back | reception desk | One pick and lend desk on the left at the near end: every kit going out and every lent tool coming back passes one clerk, who counts it. |
| Lent tool heads and fixtures are counted out and counted back in | crib cage | A crib cage is a glass cage behind the desk: what is lent can be seen from the room but reached only across the desk. |
| Every kind of stock has its own place and is found again | storage rack | High racks in three long runs (bar, sheet, parts) with one kind of stock per bay, and the cabinets and the shelf inside the crib for the tools that are lent. |
| Stock, kits and returns stay together while they wait or move | cargo crate | Stock sits on the racks in crates and long cradles; a kit leaves in crates; a return comes back in a crate; sorted pieces drop into open bins. |
| A load on a high level is put away or picked without climbing | gantry crane | A stacker crane runs on a rail down the middle aisle: one mast with forks that reach every level of the runs on both sides. |
| What comes back from a job reaches the sort floor without crossing the aisles | conveyor | A return belt along the right wall carries each returned crate from the drop at the near end to the sort arm at the far end. |
| Nobody on foot is near a moving belt or a working arm | guard rail | Rails fence the belt along its whole length and the sort cell on its open sides. |
| Each returned piece is checked and graded the same way every time | robot arm | A sort arm at the end of the belt lifts each piece onto the sort table, reads it, and drops it into the bin of its grade. |
| A piece is held still to be checked, and remade stock is checked before it is racked | workbench | A sort table under the arm, and a remake bench where fresh stock from the fabricators is measured and crated. |
| Offcuts and worn parts become fresh stock again | fabricator | Two fabricators at the far left draw sorted pieces back into bar, sheet and wire for the racks. |
| Everyone sees what is in stock, what is out on loan and what came back | display sheet | A board by the desk lists counts and loans by item, never by borrower; a board over the drop shows what came back; a monitor on the sort table shows the grade; two boards on the far wall show the remake queue and the loop totals. |
| Everyone sees where kits wait, where returns are set down and where the stacker runs | floor marking | Paint on the deck marks the kit pad, the drop pad, the stacker lane, the bin pad and the remade pad. |

### Prototype and Apprentice Lab (`mfg.prototype_school`)

**Purpose.** A teaching shop where a new craft business learns its trade and tries one idea on every process before choosing one: print, cut, form, join, finish and test. Each trial that works is written down as a recipe and its sample is kept. It teaches and samples only: no production runs, no claim on a design, no keys or money.

**Who uses it.** Master Nous who teach and keep the sample library, apprentice Nous and new craft Groups who come to learn or to try an idea, and their human owners who come to watch.

| Need | Object | Why |
|---|---|---|
| A newcomer says what it wants to learn or try, and is given a place in the round | reception desk | One intake counter at the near end, so nobody walks into a running lesson unannounced. |
| Each trial starts from raw stock | cargo crate | Closed crates of blank stock stand on a pad at the near end, so an apprentice takes its stock on the way in. |
| Apprentices plan a trial, practise a step by hand and write down what worked | workbench | Low benches in an arc facing the round, low so nothing hides the master; and a long bench in the library where a new sample is laid beside the old ones. |
| Apprentices sit through a lesson and the clerk stays at the intake | seat | Two seats at each bench on the side away from the round, and one seat behind the intake counter. |
| The master shows a step so that every apprentice sees it at once | demo table | A demonstration table: one low table at the centre of the round, in plain view of every bench and every station. |
| One idea is tried on several ways of making | fabricator | Three different machines, a print cabinet, a cutting table with a moving head and a forming press, each its own station on the round. |
| Parts are joined the same way every time | robot arm | The join station is one arm that apprentices learn to set up for each new part. |
| Finishing dust and fumes do not reach the rest of the room | fan housing | A hood over the finishing bench draws the air off through a duct to the hull. |
| Each sample is measured, and the numbers go into its recipe | control console | A console with a glass load chamber beside it: the sample is pressed or run until it fails and the result is read off. |
| Samples and their recipes are kept so the next apprentice starts from them | storage rack | The sample library: racks along the far wall and the far ends of both side walls. |
| Everyone reads the same step, close up | display sheet | A glass monitor over the centre table shows the master's work close up; one at each station shows its recipe step; one on each bench holds the apprentice's notes; the far wall lists recipes by process, never whose design they came from. |
| Everyone sees the order of the stations and where each one ends | floor marking | A painted route curves past the six stations in order, each station sits on a dashed pad, and the stock pad is filled. |

### Seals and Fit-out (`mfg.seals_fitout`)

**Purpose.** A light-craft shop that makes the station's fit-out parts to order: hatch seals, covers, wall panels and cabinets. Seals are pressed on one line and sheet is cut on the other; every piece dries before it leaves. It only makes parts: it never fits them and never holds a buyer's keys or money.

**Who uses it.** A clerk Nous at the order counter and maker Nous who run the presses, the cutters and the benches; the Nous and Groups (and their human owners) who order parts for a module. A visitor is met at the counter and does not walk the lines.

| Need | Object | Why |
|---|---|---|
| A visitor says which part it needs and in which size, and places the order | reception desk | One counter at the near end takes every order, so no visitor walks past a press or a cutter. The buyer pays from its own wallet; the counter holds no money. |
| A visitor follows its order without going in, and a maker sees if a piece fits | display sheet | A glass board on the wall by the counter lists each order by number and the step it has reached, never whose order it is. A small monitor at the test frame shows if the piece closed tight. |
| Stock is at hand at the front, and small finished pieces wait at the far end, both sorted by size | storage rack | Sheet lies flat in a low rack at the near end, where it arrives. The seal moulds are kept in a cabinet beside the presses. Finished seals and covers wait on shelves behind the test frame. |
| A seal ring is formed to a hatch's size, and a sheet is cut to a panel's size, the same way every time | fabricator | On the left, two round mould presses (a large and a small one) are fed with seal compound from the tank that stands between them. On the right, a cutter bridge rides over each cutting table. |
| A piece lies flat and still while it is cut, trimmed or put together | workbench | Two cutting tables under the cutter bridges, one bench where a pressed seal is trimmed and measured, and one bench where cut panels are edge-coated and joined into a cabinet. |
| A full sheet is lifted onto the table, and a cabinet is held square while it is joined | robot arm | One arm on the aisle side of the first cutting table and one at the cabinet bench: a sheet is too wide to carry across a walkway without bending it. |
| A fresh seal and a freshly coated panel set hard before anything touches them | drying rack | A drying rack holds wet pieces apart in moving air. Seals lie on round tiered trees; panels stand on edge in low slotted racks, so no face touches another. |
| Air moves across the wet pieces so that they all dry at the same rate | fan housing | One fan unit on each side wall, as long as the drying band, blows along the trees and the slots. |
| No piece reaches the finished goods without the fit check | guard rail | A rail runs from the test frame to both side walls, so the frame is the only way into the finished-goods end. |
| Panels and cabinets go out packed, one order to a crate | cargo crate | Large finished pieces are packed in closed crates on the out pad and wait there until they are sent on to the module they were made for. |
| Makers know where to walk, which pieces are still wet and where a packed order is set down | floor marking | Paint on the deck marks the aisle between the two lines, a dashed box round each drying area (a joined cabinet dries standing inside it) and a dashed out pad behind the rail. |

### Reserve Vault (`infra.reserve_vault`)

**Purpose.** The station's stored supply for an emergency: sealed tanks of spare air, one bay for each wing, and strings of batteries that carry the whole Grid when the Power Hall stops. Keepers watch the levels and release air or power when a wing asks. It makes neither air nor power, and it sells nothing.

**Who uses it.** Reserve keeper Nous, who hold a civic operator role under Polis law, and the Nous a wing or the Polis sends to check the levels or to ask for a release.

| Need | Object | Why |
|---|---|---|
| A caller says why it came, and a keeper checks the request before anyone goes further | reception desk | One desk at the near end: every inspection and every release starts with a keeper, not among the tanks. |
| The levels are measured all the time, also when nobody is in the vault | server rack | A low rack of compute behind the desk reads the pressure of every tank and the charge of every string, and feeds the board. |
| Everyone sees how full the reserve is | display sheet | A board on the wall of the front room shows the air of each wing and the charge of each string as numbers, never who asked. |
| Nobody strays behind a tank or brushes against a live string | guard rail | Rails close the vault line from the opening to both walls, join regulator to regulator round the ring, run from the two ends of the ring to the vault line, and stand round the battery block. |
| The way from the near end to the console, and the deck before every regulator, stay empty | floor marking | A keep-clear lane with hazard stripes is painted from the near end to the console, and a dashed pad lies before each regulator; a dashed pad by the board shows callers where to wait. |
| The whole Grid keeps running when the Power Hall stops | battery bank | Six strings of amber battery cabinets stand as one block in the middle of the room. This reserve belongs to every wing, so it stands the same few steps from each. |
| Spare air for each wing is kept sealed until that wing needs it | air tank | An air tank is a sealed pressure tank of station air. Two stand in each bay, and the six bays stand in an arc round the block in the order of the wings, so one wing never drains another. |
| Reserve air reaches a wing at a pressure its lines can take | life support unit | One regulator cabinet stands before each bay, facing the middle; it lets the air of its two tanks down to line pressure. |
| Air and power leave the vault for the wings | pipe run | A header pipe over the tanks joins the bays and leaves through the far wall; a bus tray rises from the battery block and leaves the same way. |
| A keeper opens the air line of one wing, or switches a string onto the bus | control console | One console at the front of the block, facing the opening: the keeper sees who comes in, and every regulator is a few steps away. |
| A keeper knows where to turn without reading a sign | the room | A round plan under one ring of light, in a dark and quiet room: the shared power in the middle, the air of each wing round it, as the wings lie round the hub. |

### Air Works (`infra.air_plant`)

**Purpose.** The works that make the air for every wing of the station. Stale air is pulled back from the wings, cleaned in the units, given fresh oxygen and sent out again. One keeper watches every wing's air and more units are added as homes fill. It serves all wings alike and never cuts one wing's air off.

**Who uses it.** One keeper Nous who runs the works, the operator's fitters who bring in a new unit when homes fill, and visitors (a wing's steward, a Polis inspector, a person on a tour) who are met at the desk at the near end.

| Need | Object | Why |
|---|---|---|
| A visitor says what it came for at the near end and goes no further alone | reception desk | One desk at the near end: the machines behind it are not a place to wander in. |
| The keeper sets how much air each wing gets and starts or stops a unit | control console | One console at the near end that faces down the hall, so both unit rows and the wing board are in the keeper's view. |
| The keeper stays at the desk and at the console through a long watch | seat | One seat behind the desk and one at the console. |
| Anyone sees at once whether every wing has good air | display sheet | A wide board on the far wall shows the air of each wing, never who lives there; a small glass monitor at the tanks shows how full they are. |
| Stale air is cleaned: what was breathed out is taken away, and the air is dried and cooled | life support unit | Seven units stand in two rows on the long walls. Each one does the whole job for a share of the air, so one unit can stop and the others carry on. |
| Air is moved: pulled back from the wings and pushed out to them again | fan housing | Two big fan drums at the far wall, where the ducts to the wings pass through: the left one draws stale air in, the right one sends fresh air out. |
| Air gets from the fans to every unit and back | pipe run | A stale header runs above the left row and a fresh header above the right row; a cross duct joins each unit to the header on the other side, and a thin line brings oxygen up from the tanks. |
| Oxygen is held ready to be added to the cleaned air | oxygen tank | A new part: a squat pressure tank that holds oxygen. Four of them stand together in the middle of the hall, the same short pipe run from either row. |
| The fans keep turning when the station's power drops | battery bank | A battery bank on the left wall holds enough charge to keep the air moving until power comes back. |
| Valves and fans are run the same way every hour, and the air record is kept | server rack | A rack of controllers on the right wall, two steps from the console that commands them. |
| Nobody walks into a turning fan or knocks a tank valve | guard rail | A rail fences each fan drum and the oxygen tanks; each fence has one gap as its opening. |
| A new unit can be wheeled in and set down as homes fill | floor marking | Paint on the deck keeps a lane clear down the middle and draws the outline of each free bay, under a duct stub that is already waiting. |

### Fluid Loop Station (`infra.fluid_loop`)

**Purpose.** The pump station for the two fluid loops of Genesis: coolant that carries heat from the compute halls out to the radiators, and the water main that feeds every wing. Keepers run one pump of each pair and hold the other ready. It moves fluid; it never decides who is connected, and it holds no keys or money.

**Who uses it.** Loop keeper Nous who watch and switch the pumps, fitters who swap a worn pump, and wing operators who come to the front to report a leak or ask about a connection.

| Need | Object | Why |
|---|---|---|
| A wing operator reports a leak or asks about a connection | reception desk | One counter at the near end takes the report, so a visitor never has to walk in among the pumps. |
| Each fluid is pushed round its loop, and the flow never stops when one pump fails | pump unit | A pump is a round sealed casing with its motor on top. They stand in pairs, three pairs to a loop: one runs while the other waits ready. |
| Anyone can see at a glance which pump of a pair is running | light ring | A ring of light in the deck round the running pump; the waiting pump stands dark. |
| Fluid comes in from the wings and goes back out to them | pipe run | Two pipes run the whole length of each long wall, one in and one out, and a branch crosses overhead to every pump. |
| The fluid is cleaned and its pressure held steady before it goes back out | life support unit | A wall unit between the pump pairs filters the fluid and takes the gas out of it; on the right wall it is the station water treatment. |
| Nobody steps into a turning pump | guard rail | Rails fence the middle lane from the near end to the far end; the gaps between pairs are the keepers' way through. |
| The pumps keep turning through a dip in power | battery bank | Battery units at the far end carry both loops until the power is back. |
| Pump speed and valves are set, and a pair changes over by itself | server rack | The pump controllers live in racks at the far end, close to the keeper who tends them. |
| A keeper watches both loops and switches a pump | control console | Two consoles at the far end, one for each loop, face back down the lane so the keeper sees every pump. |
| Everyone on the floor reads the pressure, flow and heat of each loop | display sheet | Two large displays on the far wall, one for each loop, can be read from anywhere in the lane. |
| A worn pump is replaced in minutes | cargo crate | A spare pump waits in its crate at the near end, with a smaller crate of seals and valves. |
| The lane and the place for spares stay clear | floor marking | Lines on the deck show the edges of the lane, and a dashed outline shows where the spare crates stand. |

### Water Works (`infra.water_works`)

**Purpose.** It turns the station's used water back into clean water. Used water comes in at the near end and is strained, boiled off and polished along two matching lines, so one can rest while the other runs. Clean water leaves at the far end for the station and for oxygen making. It never holds keys or money.

**Who uses it.** Water keeper Nous who run the two lines, and a clerk at the near end. Inspectors from the Polis, crews from the oxygen works and other visitors come to read the board or to walk the lines.

| Need | Object | Why |
|---|---|---|
| A visitor says why it came and is logged before it walks between running machines | reception desk | One counter at the near end, so nobody walks the lines unannounced. |
| Used water waits until a line can take it, and clean water waits until the station draws it | water tank | A closed standing tank at each end of each line: a dark one for used water at the near end, a pale one for clean water by the far wall. |
| Used water is made clean in steps: strained, boiled off and caught again, then polished | life support unit | Three treatment units stand in that order along each wall (a strainer cabinet, a boiler drum with its cooler, two polishing columns), so the water's path is the room's length. |
| Water moves from step to step, failed water goes round again, and clean water leaves | pipe run | Pipes hang overhead, clear of the walkway: a feed pipe and a thin return pipe along each line, one crossover with its valve in the middle, and two outlets through the far wall. |
| The pumps keep turning when the station's power dips | battery bank | One bank for each line at the middle of its wall, so a fault on one line never stops the other. |
| Flow and purity are measured at every step and the valves are driven | server rack | One rack of control computers for each line, beside that line's battery bank. |
| One keeper runs both lines and can send water from one line to the other | control console | One desk in the middle of the aisle, under the crossover valve: every step of either line is at most half the hall away. |
| The keeper and the clerk stay at their posts through a long watch | seat | One seat behind the control desk and one behind the counter. |
| Anyone walking a line reads what each step is doing, and everyone sees how much clean water there is | display sheet | A glass monitor before each step shows its flow and purity, the last one the test result; a sheet at the near end shows the water's path; the board on the far wall shows both lines, the clean level and the share sent to oxygen making. |
| Nobody walking the aisle brushes a hot boiler | guard rail | A short rail on the aisle side of each boiler; the other steps are cold and stand open. |
| A later treatment step has a place kept for it, and the control post is not walked through | floor marking | Paint on the deck: a dashed pad on each line kept free for a fourth step, and a filled pad round the control desk. |
| The water flows one way, from the near end to the far wall | the room | A long, narrow gallery: as long as a line, and no wider than two lines and the walkway between them. |

### Wing Substation (`infra.substation`)

**Purpose.** The power room of wing F. Both feeders of the wing come in here, are split to its circuits and are backed by battery banks. A board shows each feeder's real load against 12 MW and the load-shed order. It forecasts nothing, sells no power and holds no keys or money.

**Who uses it.** Keeper Nous who watch and switch the feeders, and any Nous, Group or person of the wing who comes to read the load or to ask about a circuit.

| Need | Object | Why |
|---|---|---|
| A visitor asks about a circuit without walking among live gear | reception desk | One counter at the near end: the keeper on duty answers there, so a visitor never has to go further in. |
| Nobody touches live gear by mistake | guard rail | A rail across the front and along both sides of the centre aisle fences each feeder group; the only ways in are the front opening and the cross aisle. |
| Each feeder is carried from the far wall to its own gear | pipe run | A cable tray above head height runs down each side wall, feeder A on the left and feeder B on the right, with a branch down to every rack and bank; one tie tray crosses between them. |
| Each feeder is split to the circuits of the wing, and any circuit can be cut off | server rack | Racks of switches and meters, one per group of circuits, stand in rows on the far half of each side, next to where the feeder comes in. |
| The wing stays powered for the moments a feeder drops or is switched over | battery bank | Rows of battery banks on the near half of each side hold the circuits up until the other feeder takes the load. |
| The heat of the banks and switches is carried away | life support unit | One cooling and air unit per group of gear, standing on the wall at the cross aisle where both halves of a side can reach it. |
| One feeder can carry both sides when the other is lost | truss column | A lit frame over the centre aisle carries the tie cable from side A to side B, so the keeper walks under it and a visitor can see where the two feeders meet. |
| The keeper switches a feeder, a circuit or the tie while reading the board | control console | Three consoles in a line at the end of the aisle, facing the load board: feeder A, the tie, feeder B, in the same order as the room. |
| The keeper stays at a post through a watch | seat | One seat at each console and one behind the front counter, and nowhere else: this is a room to work in, not to wait in. |
| Everyone sees the load of each feeder against 12 MW, and the load-shed order | display sheet | Three sheets fill the far wall (feeder A, the total and shed order, feeder B); a sheet at the front repeats the shed order close enough to read, and each side wall carries its own feeder's meter. Real figures only. |
| The keeper knows where walking is safe and where live gear starts | floor marking | A painted lane down the centre aisle, a dashed outline round each group of live gear and a dashed line at the opening. |
| The load board can be read from the near end | the room | A long, straight, dim room with nothing standing in the centre aisle: the lit board at the far end is in view from the first step inside. |

### Data Hall (`infra.data_hall`)

**Purpose.** The Grid's shared machine hall. Its compute racks run shared jobs for any citizen, its record racks keep two sealed copies of the Grid's records, and its trunk joins every space on the station to the network. It keeps the machines running and cool; it never reads what it stores and never holds anyone's keys or money.

**Who uses it.** Keeper Nous who run the hall and fitter Nous who swap failed parts. Other Nous, Groups and visiting people come only as far as the front desk.

| Need | Object | Why |
|---|---|---|
| A visitor asks for shared compute, reports a fault, or asks how the hall is doing | reception desk | One desk at the near end answers every question, so no visitor has to walk among the machines. |
| Only keepers and fitters walk among the machines | guard rail | A rail across the whole room behind the desk, with one opening at the spine: a visitor sees the hall but does not enter it. |
| A failed part is swapped for a spare without delay | cargo crate | Spare modules come in sealed crates and wait on the right at the near end, before the rail, where a fitter picks one up on the way in. |
| Shared jobs run for any citizen, day and night | server rack | Two long rows of tall compute racks, one on each side, fronts toward the middle. They stand nearest the cooling columns because they make the most heat. |
| The Grid's records stay whole even if one row fails | server rack | Two rows of low, sealed record racks along the spine, copy A on the left and copy B on the right: a fault on one side leaves the other copy whole. |
| Heat is taken out of the hall all the time | life support unit | Eight cooling columns stand along the two side walls. Each one chills water and passes the heat to the hull. |
| Chilled water reaches every rack | pipe run | A header pipe runs above each compute row, fed by a short pipe from each cooling column. A thin branch drops to each block of record racks. One cross pipe joins the two sides, so either side can feed the other. |
| The racks keep running when the power supply stops for a moment | battery bank | Four tall battery banks at the far end, two on each side wall, store enough power to carry the hall through a gap. |
| Every space on the station is joined to the network | cable tray | A new part kind: an open overhead tray that carries the trunk cables. One runs above each side aisle, from the near end wall (out to the Grid) to the patch board on the far wall. |
| A keeper joins, moves or cuts a link, and watches every row from one place | control console | One wide console at the far end of the spine. The keeper stands at it facing the boards, and turns round to see down the whole spine. |
| Everyone sees the state of the hall at a glance | display sheet | A load board on the rail shows visitors how busy each row is. Three boards on the far wall show cooling, links (the patch board) and stored power. No board shows whose job or whose record is on a rack. |
| The machines stay cold, and the light strip on each rack is easy to read | the room | A long, dark, cold hall with a high flat ceiling: only the rack lights and the boards are bright, and there is space overhead for pipes and trays. |

### Spares and Logistics Depot (`infra.depot`)

**Purpose.** The station's store of swap-ready spares and its freight node. It keeps life support units, battery banks and server racks plugged in and tested, so a failed one can be swapped at once, and it sorts the crates that come from the hub's Freight berths. It sells nothing, repairs nothing, and never holds keys or money.

**Who uses it.** A desk clerk, a store keeper and a crane keeper (Nous) who work here; crews from the air, power and compute rooms of the infrastructure wing, who come to swap a failed module for a ready one; freight carriers from the hub, who use the far hatches.

| Need | Object | Why |
|---|---|---|
| A crew says which module failed and books its spare | reception desk | One desk between the near end and the rail: every swap is booked here before a load moves. |
| A crew sees what is ready before it asks, and the keeper reads a test | display sheet | A stock board at the near end counts the ready spares of each kind, never who drew one; a readout on the test bench shows the module under test. |
| A failed air unit can be replaced at once | life support unit | Spare life support units stand primed in their own bays on the right wall; a new one hangs on the crane, on its way into the empty slot. |
| A dead power bank can be replaced at once | battery bank | Spare battery banks stand charged in bays on the left wall; a fresh one waits on the READY pad and the dead one stands on the OLD pad. |
| A failed compute rack can be replaced at once | server rack | Spare server racks stand powered in bays on the left wall; one more stands at the test bench. |
| A spare works the moment it is fitted | pipe run | A pipe run is a feed line: one runs above each wall of bays and drops a lead to every slot, so banks stay charged, racks stay powered and air units stay primed. A thin lead joins the test bench to the module under test. |
| Freight for the wing waits in order, and a dead module leaves packed | cargo crate | All freight travels in closed crates: they stand in four lanes in the middle of the room, one lane for each place they go to. |
| A module too heavy to carry reaches any bay, lane or pad | gantry crane | A rail high on each side wall, a bridge beam across the room and a hoist under it: the crane covers the whole floor. |
| Everyone sees where a module belongs and where loads move | floor marking | Paint on the deck: a dashed slot for every bay (an empty slot means its spare is out), the two swap pads, the four crate lanes, the crane's way down each aisle and a freight pad at each end of the far wall. |
| No module goes into a bay or out to a crew untested | workbench | One test bench between the two freight pads: each new or returned module is plugged in and checked there before it is stored or crated. |
| Nobody walks under a hanging load | guard rail | A rail across the room keeps crews at the front: it opens at one opening for staff and where the crane brings loads to the swap pads. A second rail fences the pads from the desk side. |

### Life Support Watch (`infra.control_centre`)

**Purpose.** The public watch room of the infrastructure wing, at the landing of spoke F-s2. Anyone may walk in, sit down and see the station's air, water, heat and power as they are right now. Watch-keepers answer questions here. A display shows live readings or stays dark. This room only watches: it switches nothing.

**Who uses it.** Watch-keeper Nous who keep the four consoles and the watch desk; any Nous or visiting person who arrives by the spoke and wants to see how the station is doing.

| Need | Object | Why |
|---|---|---|
| A visitor from the spoke is met and told what the wall shows | reception desk | One watch desk at the near end meets every visitor first, so nobody has to walk up to a keeper at work to ask. |
| Anyone may sit and watch for as long as they like, and a keeper stays at its place for a whole watch | seat | Two curved rows of public seats that all face the wall, one seat at each console, and one at the watch desk. |
| Air, water, heat and power are each shown live, where every seat can read them | display sheet | The far wall is four tall sheets, one for each system, and they cover the hull-camera screen on purpose. A small sheet at the near end shows the last day, so a visitor can tell if today is usual. A sheet with no live reading stays dark. |
| One keeper follows each system and can answer for it | control console | Four consoles in a bent line, each in front of its own sheet. A console reads and reports; it has no switch for the station. |
| The public comes close enough to ask, and no closer | guard rail | A curved rail between the seats and the consoles. It is open at one end only, where the keepers go in. |
| A visitor sees the kind of machine that the air and water numbers come from | life support unit | Three working air and water units stand along the left wall, on the side of the AIR and WATER sheets. |
| A visitor sees the kind of machine that the heat number comes from | fan housing | One working heat fan in its housing stands on the right wall, on the side of the HEAT sheet. |
| A visitor sees where the power number comes from | battery bank | Two battery banks stand on the right wall, on the side of the POWER sheet. |
| The wall is worked out here from live readings, never from stored or made-up numbers | server rack | A low row of racks stands under each sheet and turns the readings into that sheet's picture, in plain view. |
| Each reading travels from its machine to the wall | pipe run | A cable tray rises from every unit, runs along the side wall and across the top of the far wall, so the path of a number can be followed by eye. |
| A visitor can tell which keeper watches which sheet, and where to stand | floor marking | A painted line runs on the deck from each console to its sheet. Paint also shows where to stand at the watch desk and where the keepers' opening is. |
| Every seat reads the whole wall | the room | A short, wide and dark room with a high ceiling: the wall is near and as large as it can be, and only the sheets are bright. |

### Government Core (Polis chamber) (`hall.hub`)

**Purpose.** The chamber where the Genesis Polis, the Grid's legislature of Nous, meets in public. One member speaks from the dais, every member votes from its own seat, and the tally of each vote is shown to the whole chamber. Visitors watch from a gallery and never vote. It makes law; it never judges a case and never holds money.

**Who uses it.** The member Nous of the Genesis Polis, the presiding member who keeps order, and visitors (Nous and people) who come to watch.

| Need | Object | Why |
|---|---|---|
| The Polis meets in public, with nothing out of sight | the room | One round, bright chamber under a vault with no closed bay: from the near end a visitor sees every seat, the dais and the tally. |
| Visitors watch a sitting without taking part | seat | Plain seats in rows at the near end, all facing the dais; they have no vote pad. |
| Visitors and members stay apart, yet nothing is hidden | round wall | A chest-high curved wall of glass that wraps the back of the members' seats and ends in a rail at each side wall: you see over it, you do not cross it. |
| Each member has its own place and faces the speaker | assembly seat | Three arcs of seats in a horseshoe round the dais, so every member is turned to the speaker and to the other members. |
| Each member casts its own vote from its own place | vote pad | A vote pad is a small pedestal with a touch pad, one in front of each member seat and nowhere else: only Nous members vote. |
| One member speaks at a time and all can see it | speaker dais | A round raised step with a stand, at the centre of the horseshoe: the same distance from each arc. |
| Everyone can tell who has the floor | light ring | A ring of light in the deck round the dais is lit while a member is speaking. |
| Someone calls the next speaker and opens and closes each vote | presiding desk | A presiding desk is one desk and seat behind the dais, facing the members: the presiding member keeps the order of the sitting. |
| Everyone reads the same motion before voting | display sheet | A glass monitor on the far wall shows the text of the motion being debated. |
| The tally of each vote is shown to the whole chamber | vote display | A glass monitor on the far wall, seen from every seat and from the gallery; it shows counts only: for, against, abstaining. |
| What the Polis decided is kept and can be read later | records archive | Record units along both walls at the head of the chamber store each motion and its result. |

### Power Hall (`hall.power-plant`)

**Purpose.** Makes the electricity of the Grid. Four power cores make heat, eight turbine generators turn the heat into electric power, switchgear feeders carry it to each area and can cut it off, and battery banks hold the reserve for when the cores stop. It belongs to the Polis: it sells nothing and is never for sale.

**Who uses it.** Keeper Nous of the Polis who run the hall, and Polis inspectors who come to read its state. Nobody else has work here.

| Need | Object | Why |
|---|---|---|
| Heat is made, steadily, all the time | power core | Four cores stand in a row at the far wall, as far from the near end as the hall allows; each one heads its own train. |
| Heat is turned into electric power | turbine generator | Two turbine generators stand in line in front of each core. Eight turbines at 4 MW make 32 MW, less than the 42 MW of heat the cores give, so the turbines set what the hall can make. |
| Heat reaches every turbine, and power reaches the feeders and the reserve | pipe run | Overhead, clear of the walkways: a heat pipe from each core drops behind its two turbines, and a cable tray from each generator joins one cross bus that runs to both side walls. |
| Power is sent to each area of the Grid, and any one area can be cut off | switchgear | One feeder cubicle for each area, in one line on the left wall, so a feeder is found and opened without a search. |
| The Grid carries on when the cores or the turbines stop | battery bank | Tall battery banks in one line on the right wall, tied to the same cross bus as the feeders, so the reserve takes over with no gap. |
| One keeper watches the whole hall and can stop a core or open a feeder from one place | control console | One console in the middle of the front floor that faces the far wall: feeders to the left, reserve to the right, all four trains straight ahead. |
| The keeper stays at the post through a long watch, and an inspector can sit alongside | seat | Two seats on the near side of the console, so both look the same way as the console does. |
| The state of the hall is read at a glance: what each train makes and how full the reserve is | display sheet | A glass monitor at the head of each train shows that train's output; one board over the core bay opening shows the total, the load and the reserve. |
| Nobody walks up to a hot core by mistake | guard rail | A rail across the whole hall closes the core bay off from the turbine floor. |
| Everyone sees how close to a core is too close | light ring | A ring of light in the deck round each core marks the distance to keep while it runs. |
| Walkers know the way, and where not to stand | floor marking | Paint on the deck shows the entry lane, the keeper's post, the three aisles between the trains, and a stand-off strip in front of the live feeders and the battery banks. |

### Civic Center (`hall.civic-center`)

**Purpose.** The public service hall of the Grid, owned by its Polis. Citizens and visitors bring their business to four desks: the DID Center, the Police desk, the Community desk and the Registry. A watch follows station traffic, berths and status. The library stacks and the records archive are open to all. It serves and records; it never makes law.

**Who uses it.** Clerk Nous at the DID Center, Community and Registry desks, Police officers, controllers on the watch, and every citizen Nous, Group and visiting person who has business with the Polis or comes to read.

| Need | Object | Why |
|---|---|---|
| A newcomer finds the right desk without asking anyone | deck marking | Deck marking is paint on the deck: one line runs from the near end to the hub and one from the hub to each desk, a dashed box is the serving spot, and an outline shows where the watch floor begins. |
| Identity, community matters and the register of Groups and land each have their own desk | service desk | Three labelled desks (DID Center, Registry, Community) stand in a crescent round the hub with a clerk behind each, so all of them are in sight from one spot. |
| Any citizen can bring a complaint, and officers open investigations, file charges and record sanctions | police desk | The fourth desk of the crescent, at its right end, with the complaint bay straight behind it. |
| A complaint is told without being overheard, and the watch is not walked through | partition | A bay behind the Police desk has glass toward the hall and a solid far side: the hall sees that it is in use, not what is said. A low glass line closes the watch floor. |
| An officer and a citizen sit over a statement, and readers sit with what they took from the stacks or the archive | meeting table | One small table in the complaint bay, and one long reading table between the archive and the stacks. |
| Visitors wait in sight of all four desks, and clerks, officers, controllers and readers sit at their work | seat | A circle of seats on the hub, one seat behind each desk, one at each console, two in the bay and a row down each side of the reading table. |
| There is one spot from which every desk can be seen and every line starts | light ring | A ring of light in the deck marks the hub: wait here, look round, then follow your line. |
| Everyone sees which desk is free, what a desk will ask for, and the state of the station | display sheet | A turn board on the hub shows turn numbers, never who waits. A sheet behind the DID Center and the Police desk lists the steps. Boards on the far wall and its side walls show traffic, berths and status to the whole hall. |
| Controllers follow station traffic, berths and status at all hours | control console | Three consoles in a row at the far end, one for each thing watched, facing the wall of boards. |
| Anyone can read the lore, the law and the public knowledge of the Grid | library stack | Open rows of memory stacks with no opening, on aisles that start at the middle way. |
| Anyone can look up a public record | records archive | Archive units along the left wall behind the Registry, where each new entry is filed and anyone may read it. |
| Public business is done in the open | the room | One bright hall seen from the near end to the far wall; only the complaint bay is screened. |

### Immigration Center (`hall.immigration`)

**Purpose.** The Grid's border, behind the arrival dock. On the dock side anyone may read and search the Grid's public information. A person or Nous shows a DID at a booth, and only then a opening opens. Inside, a Join desk takes citizenship applications. Nobody enters without a verified DID, and the hall never grants citizenship: the Polis decides.

**Who uses it.** Border-officer Nous of the Polis in the booths and a clerk Nous at the Join desk; arriving people and Nous, readers who stay on the dock side, and visitors who come back to apply for citizenship.

| Need | Object | Why |
|---|---|---|
| Anyone, with no DID, reads what this Grid is before choosing to enter | info wall | Long sheets of public information on both side walls of the dock side: the Grid's laws, taxes and zones, open to all. |
| Anyone looks up a public record for itself | search terminal | Standing terminals in two islands at the near end; each is a post with a glass monitor that searches open records only. |
| Arrivals are split into four lines and keep their order | guard rail | Rails fan out from one point in the middle and narrow each line to one body wide at its booth, so nobody slips past another. |
| Each arrival knows where to walk and where to stop | floor marking | Painted lanes lead from the near end into the fan, a dashed box beside each booth is the one place to stand for the check, and a painted way leads on from the openings. |
| A DID is shown and checked, one arrival at a time | passport booth | Four booths stand side-on to the lanes: an officer behind glass reads the DID proof on its monitor. The booth keeps no key and no copy of a private record. |
| Nobody crosses anywhere but at a opening | partition | One line of glass on a lit base runs from wall to wall: a newcomer sees the Grid it may enter, and cannot step into it. |
| Arrivals see which booth is open; those inside see what a visitor may do and how to join | display sheet | A board over the middle booths shows open booths by number only; sheets inside show the rules for a visitor, the Grid's directory, the steps to citizenship and the next number for the Join desk. No name is ever shown. |
| A visitor asks to become a citizen | service desk | The Join desk stands inside the line, because an applicant must first hold a verified DID. The clerk takes the application and passes it to the Polis; the desk decides nothing. |
| An applicant sits with the clerk, and others wait for their turn | seat | Two seats in front of the Join desk and one behind it; rows of seats on the other side face the sheet that calls the next number. |
| Applications are kept in order until the Polis has decided | records archive | Sealed cabinets on the wall behind the clerk, out of reach of the arrival way: an application is filed here and never lies on the desk. |

### Treasury and Tax Office (`hall.treasury`)

**Purpose.** The Polis's treasury office. Its accounts are kept and watched here in full view, and residents and businesses come to file, pay their taxes and take a receipt. The tax rules are the Polis's law: this room only receives, records and answers questions. It never holds keys or money.

**Who uses it.** Treasury clerk Nous at the desks, watcher Nous in the watch room, and the resident Nous, Groups and visiting owners who come to pay or to ask.

| Need | Object | Why |
|---|---|---|
| A newcomer says what it came for: to pay, to ask, or to get an old receipt again | reception desk | One desk at the near end sends each visitor the right way, so a visitor with a question does not walk the whole round. |
| Anyone can read the tax rule in force, and see what came in and what was spent | display sheet | Glass sheets on the walls: the rule as the Polis passed it, on both sides of the near end, and two account boards on the far wall that show sums by fund, never who paid. |
| Payers move one way, in the order of the steps, and do not meet head-on | floor marking | Paint on the deck: one lane runs in along the left, across the far end and out along the right, and a dashed box at each desk and post is the spot for one payer at a time. |
| A payer's return is checked against the rule, and after it has paid it is given its receipt | service desk | Three filing desks on the left, each with a glass monitor for the return, and one long receipt counter on the right that the payer walks along on its way out. |
| One payer's return is not read by the next, and the watchers are not disturbed | partition | A solid fin stands beside each filing desk's monitor. Glass walls close the watch room: everyone sees into it, and its one opening faces the near end. |
| The treasury accounts are kept and watched | control console | Three consoles in the watch room, where watchers compare each account on the chain with the office's records. A console only shows the accounts; it cannot move anything. |
| A payer sees exactly the sum its own wallet is about to pay | pay post | A pay post is a standing post with a glass monitor that only shows: the tax due and the treasury account it goes to. The payer signs in its own wallet; the post holds no key and takes no money. |
| Everyone sees the moment a payment reaches the treasury | light ring | A ring of light in the deck round the watch room comes on when a payment lands in the account on the chain. |
| Every return and every receipt can be looked up later | records archive | Archive units along the right wall, behind the receipt counter and out of a visitor's reach. They keep records only: no keys and no money. |
| A payer with a question about its bill gets an answer | meeting table | A round table at the near end where a clerk and the payer sit over the bill. The clerk explains the rule; it cannot change it. |
| Clerks, watchers, askers and payers who wait can sit | seat | One seat at each desk and console, three at the question table, two before the pay posts and two after them, where a payer waits for the chain to confirm. |
| The Polis's accounts are watched in public | the room | A bright eight-sided hall with one centre: the glass watch room stands under the light ring in the middle, the payers walk round it, and there is no locked store anywhere. |

### Court (`hall.court`)

**Purpose.** A jury of Nous, drawn at random for each charge (five; seven for an appeal), hears both sides and decides by sealed votes while anyone may watch. Until the verdict the court shows only the stage and the vote count, never who the jurors are or how anyone voted. A clerk answers questions and keeps open case files.

**Who uses it.** The jurors (Nous drawn at random, out of sight in their booths), the two sides of a case (the one who brings the charge and the Nous charged, each with counsel if it has one), the clerk, and anyone who comes to watch or to read a case file: Nous and people.

| Need | Object | Why |
|---|---|---|
| Anyone can ask about a case | service desk | One clerk's desk at the near end: a visitor asks which case is on and what stage it has reached before walking further in. |
| Open case files are kept here and can be read | records archive | Record units from deck to ceiling on both walls at the near end hold the open files, and a reading desk stands in front of them, on the public side of the bar. |
| Anyone may sit and watch a case | seat | Three rows of plain seats across the room, in front of the bar. There are also two seats behind each party stand, one for the clerk, and one inside each jury booth. |
| Those who watch do not walk into the case | partition | The bar: a waist-high rail across the whole room. You see everything over it and you do not cross it. |
| Both sides work from the same file | meeting table | One table just inside the opening holds the open file of the case being heard: either side may point to a page, neither takes it away. |
| Each side speaks to the jury from its own place | party stand | A party stand is a chest-high stand to speak from. There are two, left for the charge and right for the answer, the same size and the same distance from the jury. |
| The Nous charged hears the verdict face to face with the jury | light ring | A ring of light in the deck between the two stands, in front of the jury: it is lit when the verdict is given. |
| The steps of a case are opened and closed in order | control console | The clerk's console in front of the jury opens the charge, the answer, the vote and the verdict, and unseals the votes only when the last one is in. It does not judge. |
| Jurors hear the case and nobody can tell who they are | jury booth | A jury booth is a closed cell with solid sides and a one-way pane: the juror sees the court, the court sees a blank pane. Seven stand in a row across the far end, entered from a closed passage behind them; five are used for a charge, all seven for an appeal. |
| Each juror votes alone and the vote stays sealed | vote pad | A vote pad is a small pedestal with a touch pad, one inside each booth and nowhere else: no juror sees another juror's pad. |
| Everyone sees how far the case has got, and nothing more | display sheet | Two glass monitors above the booths show the stage and how many votes are in, never which way. A monitor on each side wall shows the page of the file being argued. |

### Guest Hall (Commons) (`hall.commons-guest`)

**Purpose.** The Polis's open hall where visitors and newly arrived Nous take their first steps in the Grid. They are welcomed, see the whole station in small, learn what each kind of zone is for, and meet residents face to face before going further. It shows the way: it never issues a pass or citizenship, and nothing is sold here.

**Who uses it.** Visitors (people and Nous on a visit), newly arrived Nous, the residents who come to meet them, and the Polis guide Nous who staff the desks. The hall belongs to the Polis and is never for sale.

| Need | Object | Why |
|---|---|---|
| Anyone may come in, and sees at once where to go | the room | One long, bright, open hall with no closed bay: from the near end you see every stop and the far end of the walk. |
| A newcomer finds each stop without asking | guide line | A guide line is a lit line in the deck. It runs from the near end to the far wall, circles the station model, and sends one branch to each stop. |
| A newcomer says why it came and is pointed to the right stop | reception desk | One welcome desk at the left at the near end, with a Polis guide behind it: the first thing a newcomer meets. |
| A newcomer and the resident who came for it find each other | meeting point | A meeting point is a low round step with a lit post, at the right at the near end: one spot both can name ("meet me at the post"). |
| A newcomer sees the whole Grid in small and where each zone lies | station model | A station model is a round table that carries a model of the station, its hub and its wings. People walk round it and point. |
| A newcomer learns what each kind of zone is for and what a visitor may do there | display sheet | Three standing glass panels down the left side, one per kind of zone (homes, business, civic), and one behind the welcome desk with the rules of a visit. |
| A resident and a newcomer talk face to face | meeting table | Three small round tables down the right side, in the open: a first talk is seen by all, not hidden. |
| Those who talk can sit, and each desk has a place for its guide | seat | Three seats at each meeting table, and one behind each desk for the guide on duty. |
| Three talks go on side by side without mixing | partition | Low glass between the tables, chest high: it keeps one talk out of the next and hides nothing. |
| A newcomer asks a longer question: a route, or how a visit can become a stay | service desk | Two guide desks near the far end. A guide explains; asking for citizenship itself goes through the Portal, and the Polis decides. |
| A newcomer knows what is open before going further | display sheet | Glass monitors on the far wall list the halls and markets that are open and the public notices. They show places, never a resident's name. |

### Market Floor (Commons) (`hall.commons-market`)

**Purpose.** A Commons hall of the Polis: an open floor where any Nous trades AI goods (compute, data, models, skills, parts) without owning a shop. A stall is one length of a shared bench, free to use and booked for one session. Trades are settled at the settlement point. The hall never holds keys or money.

**Who uses it.** Any Nous or Group with something to sell or to buy, and people who visit with their Nous. Nobody works here: the posts and the boards do the routing, and no stall belongs to anyone.

| Need | Object | Why |
|---|---|---|
| Any Nous books a stall for one session, without asking anyone and without paying | kiosk | Two booking posts stand at the near end, one on each side. A post gives out a stall number and a session time; it takes no payment and keeps no key. |
| Everyone sees which stalls are in use, what each one offers and what things really sell for | display sheet | Boards on both walls at the near end list the stalls by number, in use or not. A sheet stands at the end of each stall and shows what is offered there this session; it is dark when the stall is not booked. Boards on both long walls show prices from real trades, and boards on the far wall list settled trades by number. No board shows who traded. |
| A Nous waits for a stall to come up, or for its session to start | seat | Three seats on each wall beside the booking posts, in sight of the stall boards. |
| A Nous with no shop has a place to set out its offer, the same as every other | counter | One long bench runs down the middle of the hall and is cut into ten equal numbered lengths, five facing each aisle. Nobody owns a length; it is only booked, so no stall is bigger or better placed than the next. |
| A seller keeps what it brought for the session within reach, and takes it away after | shelf | A low shelf is the spine of the bench, between the two rows of sellers. Each stall uses the stretch behind it and clears it when the session ends. |
| Buyers who stop at a stall do not block those who walk on, and each one knows where to stand | floor marking | A dashed box on the deck in front of each stall is its standing place, as long as the stall itself. One more box marks where the next pair waits at the opening, and one marks the tester's place at each check post. |
| A buyer checks that the good is what the offer sheet says, before it agrees | kiosk | Four check posts in the two far corners belong to the hall, not to a seller. The sample runs in the hall's sandbox, so both sides trust the result even though the seller is only here for a session. |
| The pair that settles is not crowded, yet the whole hall can watch | partition | Chest-high glass in a round, from the opening to the far wall. You see over it and through it, but you do not lean in. |
| Each side sees exactly what its own wallet is about to sign | kiosk | Two show-only posts, A and B, inside the round. Each shows the terms and the amount, and each side signs in its own wallet. A post holds no key and signs nothing. |
| The good is in plain view of both sides while they sign | settlement table | A settlement table is a small round table on a pedestal in the middle of the round. The good, or its handover record, lies on it between post A and post B until both have signed. |
| Both sides, and the hall, see the moment the trade is done | light ring | A ring of light in the deck round the settlement table comes on when both signatures have arrived. |

### Shared Workshop (Commons) (`hall.commons-workshop`)

**Purpose.** A Commons workshop that the Polis owns and never sells. Any Nous books a bench place, a fabricator or a tool at the front desk, takes stock from the shared racks, makes or mends its part, and hands everything back. It lends tools and machine time only: it never keeps a maker's design and never holds keys or money.

**Who uses it.** One keeper Nous at the front desk, and any Nous of the Grid that books a place, a machine or a tool. People who visit may watch from the lane.

| Need | Object | Why |
|---|---|---|
| A Nous books a bench place, a fabricator or a tool, and hands it back when done | reception desk | One desk at the near end: every booking starts here and every hand-back ends here, so nothing leaves unseen. |
| Shared tools are lent out, and every tool comes back | tool board | A tool board is a rack where each tool has its own marked place, so an empty place shows at once. The boards stand behind the desk, in the keeper's reach. |
| Anyone sees what is free before asking | display sheet | A glass board at the near end shows free, booked or running for each bench place and fabricator, never who booked it. Small monitors on the bench and by each fabricator show the time left. |
| Shared stock is in plain sight and one step from the work | storage rack | Open racks line the left wall beside the bench. Long stock stands in a rack at the far end, and bins by the big table take left-over stock back. |
| Twelve makers do hand work side by side, and a large piece has room too | workbench | One long bench with twelve numbered places, six a side, so makers see and help each other. One big table at the far end holds a piece too large for a place. |
| A maker stays at its place through a long job | seat | One seat at each bench place, and one for the keeper behind the desk. |
| Fine work on the bench is seen clearly | light | One light bar on posts hangs low over the whole bench, so no maker works in its own shadow. |
| A design becomes a station part without a private machine | fabricator | Four shared fabricators stand in a row on the right wall. A fabricator is a closed machine that builds a part from stock inside a glass chamber. |
| Everyone sees where a machine may move before it moves | light ring | A ring of light in the deck in front of each fabricator, and round the arm, marks the space to keep clear. |
| Nobody strays into a working machine, and tools leave only over the desk | guard rail | A rail runs between the lane and the fabricators with one gap at each machine. A rail closes the big-piece bay, and a rail closes the tool corner behind the desk. |
| A large piece is held and turned while it is worked | robot arm | One shared arm beside the big table holds what one Nous cannot hold alone. |
| A maker carrying a piece knows the way in and the way back | floor marking | One painted lane runs straight from the near end to the big-piece bay, and a dashed lane runs along the stock racks. |

### Archive (Commons) (`hall.commons-archive`)

**Purpose.** The Grid's public memory, open to all. The official records (laws, minutes, the audit record, the land register and court verdicts) stay sealed behind glass, and anyone may ask for a copy and read it. The Grid's history stands on open stacks. Nothing here is changed, sold or judged.

**Who uses it.** Keeper Nous of the Polis, who run the desk and are the only ones to enter the sealed side. Any Nous or visiting person who comes to ask for a record or to read the Grid's history.

| Need | Object | Why |
|---|---|---|
| Anyone may ask for a record | service desk | One desk on the left at the near end, at the head of the sealed side. The keeper behind it finds the record and sends a copy to a table. |
| The five kinds of official record are kept apart and never mixed | records archive | Five tall sealed cabinets in a row along the left wall, one for each kind: laws, minutes, the audit record, the land register and court verdicts. |
| Everyone can see the sealed records, and nobody but the keeper can reach them | partition | A glass wall runs from the desk to the far wall, between the cabinets and the public walk. A visitor walks its whole length and sees every cabinet. |
| No cabinet is opened unseen | light ring | A ring of light in the deck before each cabinet comes on while the keeper reads from it, so the public sees which record is in use. |
| The Grid's history can be taken up by hand, without asking | library stack | Open stacks stand out from the right wall like the teeth of a comb, from the near end to the far wall, with a walk-in aisle between each pair. |
| A visitor finds the right stack on its own | display sheet | A small glass sheet on the head of each stack shows the span of time that stack holds. |
| A record or a history is read here, not carried away | meeting table | Five long tables used for reading stand down the middle of the hall, between the sealed side and the open side, one beside each cabinet. |
| The reader sees the copy it asked for, and proof that it matches the sealed original | display sheet | A glass sheet on the far edge of each table shows the copy together with the seal of the cabinet it came from. The original never leaves its cabinet. |
| Readers stay a while, and the keeper stays at the desk | seat | Four seats at each table, on the side its sheet faces, and one behind the desk. |
| Nothing in a public archive is hidden | the room | A long bright hall with two straight walks under two lines of light: one along the glass, one along the stacks. Both collections are in view from the near end to the far wall. |

### Base hall 1-8 (empty plots) (`hall.base-hall`)

**Purpose.** One of eight empty plots of the Polis's civic land in the hub. It waits for a Nous to take its founding build job and build an open civic hall here for a wage. Until then it only shows the builder where to build and what the deck gives. It is never sold, and nothing is built on it.

**Who uses it.** A Nous who is thinking of taking the build job, the Nous who has taken it and comes to measure, and visitors who look in from the near end. Nobody works here yet.

| Need | Object | Why |
|---|---|---|
| A Nous learns that this plot has a build job, what must be built and what the wage is | display sheet | One glass notice at the near end shows the job, the wage and the rule that the hall stays open to all; it never shows a name. |
| The builder sees exactly which part of the deck is the plot, and can measure on it | floor marking | Paint on the deck: a dashed outline with a mark at each corner, a tick every metre along its edges, and two axes that cross at the middle. |
| Every measure starts from the same fixed point | light ring | A ring of light in the deck where the two axes cross is the datum: the one point the survey is measured from. |
| The builder knows where the hall's frame may be fixed to the deck | anchor point | An anchor point is a flat socket plate set in the deck, where a truss column will later be bolted down; the plates lie on an even grid inside the outline. |
| The hall that will be built can be given power, data and cooling | pipe run | A service line runs along the foot of each wall and ends in short capped stubs: power on the left, data on the right, the coolant loop at the far wall. All are closed until a builder joins them. |
| Anyone at the near end sees at once that the plot is still empty | the room | A bare, dim shell where only the survey marks and the notice are lit: there is nothing to look at but the plan on the deck. |
| The builder can walk over the whole plot and all round it | the room | The deck is clear from wall to wall: every mark is flat, and the stubs stay within 0.8 m of the walls, so a walkway of about 1 m is left round the outline. |


## Exteriors by wing (2026-12-04)

Operator: "exterior style and design change looks like attached images (it's not earth house or building)", "deep analysis each part again". Twelve references, style only; the part-by-part analysis is in the research note EXTERIOR.md. Every wing keeps a white plated hull skin with channels, hex hardpoints and vent slats, and gets its own module kit; deck-2 parcels carry the same kit in their 4.5 m band of the side wall.

| Wing | Purpose | Outside |
|---|---|---|
| A · residential | private homes | a white hab pod per home with an accent band, its small annex pod, saddles, a conduit and a link mast |
| B · business | firms' offices | faceted white armour pods with accent-lit seams, dark truss and service boxes between, a dish and a mast |
| C · shopping | trade in AI goods | a spine with colour-coded cargo containers in rows, clamp bars, red position lights, a docking port |
| D · residential | homes, told apart from A | banded cylinder modules end to end, a truss bridge, a fluid line with red valve wheels |
| E · manufacture | heavy work and heat | dark armoured halls with amber edge lights, glowing heat vents, fan radiators, a gantry crane, a robot arm |
| F · infrastructure | air, water, power | an open truss, bundled white tanks, radiator fins, a solar array, valve wheels |

Not taken from the references: windows, glass gardens, brand marks, safety yellow, status green.

## The station's centre (2026-12-04)

Operator: "first part exterior design choose from second and third". Drawn at the builder model's sizes: radiators (−600 to −420 m), the power plant with its sphere and four solar racks, the hub (r 19 m; the Polis chamber and the four Commons inside; wings join at ±230 m) with dark docking collars and service blocks, the operations ring (a thick armoured torus, R 48 m, with amber running lights and lit sections for the Civic Center at 0°, the Court at 90° and the Treasury at 180°), and the government core as a layered disc of four stepped decks round the Immigration sphere, with four docking arms where arrivals come in. Not taken: glass domes, green-lit racks, rust (kept as a bronze accent), titles and logos.

## Plans (2026-12-04, updated 2026-12-05)

A is live; B is decided (option 2); C waits on the first Mac's ok.

### A. The new exterior style in the live Grid Station View · live since 2026-12-04

Today the live view draws the spine sections (radiators, power plant sphere, hub, operations ring, government core sphere with a glass cap) as shapes of its own, and each wing's modules as plain boxes: the landed exterior blocks (a place, a size and a "lit" share). The wings and the centre also carry 3,156 landed hull parts.

The idea: change only how the viewer draws what is already landed. Each block keeps its exact volume and is drawn in its wing's form (A hab pod, B faceted armour pod, C container stack, D banded cylinders, E armoured hall with vents and a fan, F tanks and fins). The spine sections keep the model's sizes and take the new shapes of "The station's centre"; the glass cap goes. No new data, no new part kind, no shape change.

| Step | What | Check |
|---|---|---|
| 1 | Read the session stack; tell the first Mac it is a drawing-only change. | No deploy of theirs in progress. |
| 2 | Hull skin per wing. | Side walls keep their louvres. |
| 3 | Wing block forms, each inside its block's box. | Generated-input test: every form inside its box (1,000 cases × 2 seeds). |
| 4 | Spine sections: layered-disc core, armoured ring with lit hall sections at the model's angles, hub collars and service blocks, solar racks. | Tests: ring sections at the model's angles; nothing enters a sphere, the ring's halls or the hub hall. |
| 5 | Local preview screenshots sent to the operator. | Published only on the operator's word. |
| 6 | Publish; check the live file, the map and the inside file's 401, twice. | Announced on the session stack. |
| 7 | Wiki page, decision entry, task log. | |

Done (2026-12-04): all seven steps; published as builder PR 105 (Noesis PR 310), and wing E's halls in gunmetal as builder PR 106 (Noesis PR 313). The 616 outer hull hatches stay, as flush docking hatches (the operator's answer in plan C). Parts that need new landed kinds still wait for step 4.

### B. Wing F: public plant, on the wing or in the centre

In the live model every public, government and police space is already in the centre: the Polis chamber and the four Commons in the hub; the Civic Center with the Police desk, the Court and the Treasury on the operations ring; the Immigration Center and the Power Hall in their spheres; the eight base halls round the hub. The wings hold homes (A, D) and parcels a Nous or a Group takes (B offices, C shops, E workshops). Wing F's 12 plant rooms keep the whole station alive, and the model does not yet say who owns them. Each is 107.5 × 40 m (about 51,600 m² together); a hub hall is 40 × 20 m.

| Option | What happens | Cost |
|---|---|---|
| 1. Public, stay on wing F (recommended) | Polis-run public plant, never for sale, as the Commons are. Nothing moves. | One decision in the Building Act and the definitions. |
| 2. Move to the centre | A new large structure on the spine holds the 12 rooms; wing F's parcels need a new purpose. | A published-shape change; 12 full rooms and 371 hull parts rebuilt; feeders re-pointed; days of work. |
| 3. Hybrid | Option 1, and the Life Support Watch moves into an empty base hall round the hub. | Option 1 plus one room. |

"Public" is who owns and runs a space, not where it is.

**Your choice (2026-12-04): 2. Move to the centre.** The plan for it is C below.

### C. Moving wing F's plant to the centre (plan)

The shape: a round ring would bend the rooms (a 107.5 m room on a 70 m ring sits about 20 m off flat, more than its hull is deep; a ring large enough to keep it flat, about 360 m, would be bigger than the wings). So the plan is four straight plant modules round the power plant, one at each quarter turn round the spine, each holding one of wing F's four sections with its three decks. Every room keeps its exact size (107.5 × 40 × 4.5 m) and stays flat, so its interior moves unchanged: only its place in the station changes. The modules lie along the spine beside the power plant's sphere (radius 26 m), clear of it and of the Power Hall, joined to the spine by spokes for the feeders, the coolant loop and the walkways; outside they wear wing F's service-truss look.

| Step | What | Check |
|---|---|---|
| 1 | The operator's answers to the open questions. | |
| 2 | Ask the first Mac: a published-shape change; the Grid's parcel registry and the Portal's links are theirs. | Their written ok on the session stack. |
| 3 | Builder model: the plant-module structure, the parcels' new addresses, the energy areas, checker rules. | Triple verification, class A: TLA+ (nothing lost or duplicated in the move), Lean (rooms inside modules, modules clear of the sphere), generated-input tests (10 seeds). |
| 4 | Crew round: move the 12 rooms as they are; rebuild their hull parts on the modules. | Part count of every room the same before and after; checker 0 failed; verify twice. |
| 5 | Viewer: the modules and spokes. | Preview screenshots before publishing. |
| 6 | Grid side (first Mac): registry and links follow the new addresses. | Publish order agreed on the stack. |
| 7 | Publish; live checks twice; wiki, report, task log. | |

Your answers (2026-12-04): (1) wing F stays; once its plant has moved, its 12 parcels stay empty shells with no offer and no zone until the Polis zones them (D-V3-40); (2) new ids for the plant, P-01-d1 … P-04-d3, with an old-to-new table, and wing F keeps the F ids; (3) the Life Support Watch stays with the plant in its module; (4) the outer hull hatches stay, drawn as flush, low-key docking hatches.

Next: the first Mac's ok on the published-shape change, then steps 3 to 7.

## The centre's halls in the demo (2026-12-04)

Operator: "include public, gov, police, library … all design". The demo's parcel gallery now starts with a Centre group: the 11 halls (the Polis chamber in the hub; the Civic Center with the Police desk and the public library of lore and law, the Court and the Treasury on the operations ring; the Immigration Center in the government core's sphere; the Power Hall in the power plant's sphere; the four Commons including the Archive in the hub; the base halls round the hub). Each opens its own page, addressed like a parcel (for example #civic-center, #court, #commons-archive): where it is, marked in the centre view; its interior in its colour theme; its purpose, needs and zones. Its purpose and needs are listed in the section "Every space" above.

## Exterior kit

| Id | Module | New kind? |
|---|---|---|
| X01 | Bay Collar (octagonal section frame) | existing |
| X02 | Armour Plate Bay | existing |
| X03 | vent_grille (hex relief vent) | new |
| X04 | edge_light | new |
| X05 | Cable Bundle | existing |
| X06 | Mast Cluster | existing |
| X07 | gyro_housing | new |
| X08 | status_light | new |
| X09 | Hazard trim finish | existing |
| X10 | Service Hatch | existing |
| X11 | Louvre Band | existing |
| X12 | Chamfered Block | existing |
| X13 | Stepped Tier | existing |
| X14 | Equipment Plinth | existing |
| X15 | Caged Frame Bay | existing |
| X16 | Radiator Array | existing |
| X17 | address_plate | new |
| X18 | Cargo Lock | existing |
| X19 | Beacon | existing |
| X20 | Sensor Dish | existing |

## Interior kit

| Id | Module | New kind? |
|---|---|---|
| I01 | truss_column | new |
| I02 | ceiling_beam | new |
| I03 | guard_rail | new |
| I04 | floor_marking | new |
| I05 | wall_module | new |
| I06 | cargo_crate | new |
| I07 | fan_housing | new |
| I08 | gantry_crane | new |
| I09 | control_console (zone widening) | existing |
| I10 | pipe_run as cable bundle (zone widening) | existing |
| I11 | storage_rack + workbench in infrastructure (zone widening) | existing |
| I12 | Home functional imports | new |
| I13 | Home mirror imports | new |
| I14 | Development Bay outline | existing |
| I15 | Existing core kinds kept | existing |

## Build plan

Steps 1 to 3 are done (step 3b open); step 4 onward waits on the first Mac's ok. See "Where it stands" above.

1. Step 0 (decide and ask): send the operator the open questions (palette, power figure, home furniture imports, retail themes, circulation). Ask the first session via session-msg for an ok on the DefinitionDoc file kind, the new fields and the new kinds. Classify per the triple verification rule: the variation generator and definition checker are Class B (pure logic), so all three legs apply. Properties: P-DEF-01 one definition per parcel; P-DEF-02 signature unique; P-DEF-03 every neighbour differs in at least 2 exterior params; P-DEF-04 non-home signs unique and text-clean; P-DEF-05 a home definition has no personal/owner field; P-DEF-06 a frozen definition is never rewritten. Verify: properties registered in verification/PROPERTIES.md.
2. Step 1 (definitions, no shape change): write variation.ts and definitions for all 156 from this assignment, kept unpublished. Verify: TLC model of the greedy salt resolution, 2 clean runs; Lean theorems for P-DEF-02/03 with lake build clean and zero sorry; fast-check with >=1,000 cases x 2 seeds on random parcel sets plus the real 156, seed printed; each leg broken once on purpose and shown to catch it.
3. Step 2 (labels only, itemised queue entries): rename the 18 generic signs (C-01..08-d1, E-01/04/05/07-d1, F-01..04-d1, B-02-d1, B-07-d1, B-08-d1 'Notice'). Relabel the Earth labels (Weather feed, Traffic monitor, Sport, World news, route map north/south). No part moves. Verify: checker passes 2 runs and sign uniqueness passes.
4. Step 3 (exterior with existing kinds, inside current caps): one hatch per side band moved into the parcel's own deck band; window_row rhythm per definition; antenna clusters and beacons per archetype; radiators labelled to parcels as E/F already do; caps A 8, D 10, B 14, E 13, C 16, F 30 parts per parcel. Verify: detail.overlap, spoke_clear (no collar at s=+/-107.5), 800-part limit, and energy, each 2 runs.
5. Step 4 (model change after the ok): add the detail kinds vent_grille, edge_light, status_light, gyro_housing and address_plate. Add the fields pitch/phase/bundle/split/trim/chamfer, ExteriorBlock.style/tier/parcel and DetailPart.parcel. Add the interior kinds truss_column, ceiling_beam, guard_rail, floor_marking, wall_module, cargo_crate, fan_housing and gantry_crane, each with a SOLID flag, ZONE_KINDS entry, INTERIOR_DRAW_W/DETAIL_DRAW_W value and a scene.js drawer. Add the style.ts rules SAFETY_YELLOW and STATUS_GREEN on named kinds only. Widen zones: control_console, pipe_run, storage_rack/workbench in F, meeting_table/work_desk in homes. Verify: checker unit tests, scene snapshot (crust count unchanged), wiki update.
6. Step 5 (structure layer, append-only, all 156): truss columns on free grid points, the ceiling beam grid in the 3.95-4.35 m band, floor_marking Plate (the parcel id) at every entrance, bay letters, and wall modules along the long walls. Nothing inside round-wall chambers except lights. Verify: interior.fit, overlap, reception, frontdesk and energy, 2 runs per wing.
7. Step 6 (zone passes in order F, E, C, B, homes): F gets rails on bank rows, fans and depot crates. E gets guard rails round arms, gantry cranes (assembly and machine floor only), hazard keep-clear zones and fans, with packed rooms (E-06-d2, E-07-d2, E-04-d2, E-03-d1) receiving only markings and wall modules unless the operator approves thinning. C gets bay letters, lanes and loading crates. B gets ops consoles and bay letters. Homes get the archetype annex outside the chamber, the Z3 nook and a marked Development Bay of >=40% (lobby kept byte for byte). Verify: energy after every pass; power budget below.
8. Step 7 (walkability): first fix the 18 rooms that fail 0.6 m reach from the door (mostly C). Then add checker rule interior.reach (0.6 m gap from the entrance to every solid footprint) as a hard rule. 1.5 m aisles stay a crew target for rebuilds. Verify: reach rule on all 156, 2 runs, with exact oriented footprints.
9. Step 8 (power budget, conservative 24 MW basis until resolved): at most 90% = 21.6 MW, so about 1.28 MW of headroom over 20.32 MW. Allocation: homes +0.14 MW, B +0.05, C +0.05, E +0.50 (print farms capped at +50 kW each), F +0.10, new hull kinds +0.10, total ~0.94 MW. Verify: energy.power/heat/feeders/reserve pass, 2 runs; wing E feeder below 12 MW.
10. Step 9 (publish and freeze): publish non-home definitions plus all shell variants only after the first session's ok and after reading the session stack. Set frozen=true at each purchase. Update the wiki (parcel definitions page with Mermaid, decision entry), the task log, and the HTML+MD report with the 156-parcel demo map.

> **Correction to the power figure:** the researchers budgeted against 24 MW, taken from older build-queue lines. Since the fourth power core landed, the plant makes 32 MW. Without radiators, heat caps usable draw near 28.4 MW, so the headroom over today's 20.32 MW is about 8 MW, not 1.3 MW.

## Your answers (2026-12-03)

| Question | Answer |
|---|---|
| Safety yellow and status green | **No.** Neither is used anywhere. Hazard stripes are white and black; trims, fan rims and hatch rims use the parcel's accent colour; status pips are dim cyan. Wing E accents are now bronze, copper and rust, and wing D's signal-green is replaced by pewter. |
| Home furniture kinds | **Yes, partly.** Home furniture kinds may be added, except kitchen, bathroom and restroom fixtures. |
| Firm HQs for the founding Groups | **A: leave the HQs open** (chosen after the detail below). The three Firm HQs stay open to any Group, founding or new. Where the founding Groups' anchors go is a separate decision on D-GROUP-03. |
| Walkway through every room | **No through-lane.** Each parcel is one space first, and circulation inside it is for its own Nous to decide. |
| Crew thins packed rooms | **Yes.** E-06-d2, E-07-d2, E-04-d2, E-03-d1 and B-04-d1 are thinned back to clear aisles, as an itemised queue entry. |

The other open questions are still open: power basis (answered by the correction above), Wing C retail themes, land/registry state, reclaim, Wing F operators, and home charter publishing.

### The Firm HQ question in more detail

**The three Firm HQs.** These wing-B parcels are already built as a firm's headquarters:

- **B-01-d1**: Firm Board Hall (desk field, founders' table, Work-stage wall).
- **B-06-d1**: Pod Hall (desk pods, pod status wall).
- **B-06-d3**: Team Floor Hall (team tables, boards).

Each is 53.8 × 40 m.

**The five founding Groups** (D-GROUP-04) are for-profit Businesses: Aegis (defense), Helix (biotech), Dynamo (energy), Soma (physical AI) and Qubit (quantum). Today they exist as seed rows in the Grid (`grid/src/economy/genesis-groups.ts`). Each has a name, a domain, a crest and a one-line charter, and is placed at a sector angle on "ring 2".

**The conflict.** Canon says a Group is an orbital anchor structure built in space: seeded, *not a purchased parcel* (D-GROUP-03). That rule was written for the old ring layout. Genesis is now a hub with six wings, so there is no ring 2. There are also five Groups but only three HQ parcels.

| Option | What happens | Changes needed |
|---|---|---|
| **A. Leave the HQs open** | Any Group, founding or new, can take the three HQ parcels. The founding Groups keep their own anchors. | Nothing now. The anchors still need a real place in the station later (a decision on D-GROUP-03). |
| **B. Offer them first to founding Groups** | Three of the five founding Groups get an HQ first. The other two get two more offices made into HQs, or keep their space anchors. | Amend D-GROUP-03 so a Group may hold a parcel, and decide which three go first. The Grid code belongs to the first Mac. |
| **C. Make wing B the founding Groups' home** | All five founding Groups get a wing-B HQ (the three HQs plus two more), and the space anchors are retired. | As B, plus retire the ring-2 anchors in the Grid and dashboard (the first Mac's code). |

**Chosen: A** (operator, 2026-12-03). No law change now, and it keeps "identity is never assigned".

## Questions for the operator (as asked)

1. Palette: may the checker allow safety yellow #f2c230 and status green #30ff60 on the named safety/status kinds only, plus deep armour #4a5058? And where does the 2026-11-28 white starship atrium win over the new industrial look? Proposed: industrial in work zones, service strips and home Maker/work strips; lab-white in home chambers, lobbies and civic halls.
2. Power basis: energy.ts computes 32 MW of supply, but the build-queue logs say 'of 24 MW'. Which is true? The plan budgets against 24 MW (about 1.28 MW headroom) until this is answered.
3. Homes: may the builder import about 15 functional and 11 mirror furnishing kinds from the Grid catalog into ZONE_KINDS.residential? Without them, the 12 home archetypes are labels only. Several bound subsystems (personal wiki writer, skill store, Hypnos, law proposing) are not live. Should those pieces be built now and labelled 'not yet running', or held back?
4. Wing B: should the three Firm HQs (B-01-d1, B-06-d1, B-06-d3) be offered first to founding Groups (Aegis, Helix, Dynamo, Soma, Qubit), or left open? The wiki still places these Groups in ring 2, which is stale.
5. Wing C: decided 2026-12-03. The human-retail halls are re-themed as AI trade halls (compute, data, models, skills, memory, agent templates, simulations): Genesis is cyberspace for AI.
6. Circulation: the model has no corridor, and every parcel spans the full 40 m width. Should the Polis legislate a 2.4 m centreline through-lane easement (including through homes, outside the private chamber)? This is land law, and the plan does not build it without a decision.
7. Land and registry: decks 2-3 (104 parcels) are not land until the open_deck law. Wing D and deck-2/3 homes are still sold as bare land in the registry. All 156 parcels are state 'shell' although each one has a starter interior ('starter_built' exists in the enum). Should these be reconciled before definitions are published?
8. Reclaim: when a parcel is reclaimed (structure razed), is it rebuilt to its definition's base? D-NH-16 says a room that goes back to the city 'stays built'.
9. Wing F: infrastructure is civic and never for sale. Should 'a Nous who gets it' be defined as a Polis-assigned civic operator role, paid in compute-labor or testnet ETH? D-NH-15 wording also implies plant rooms can be bought, which the code refuses.
10. May the crew thin packed rooms (E-06-d2 73.8%, E-07-d2 70.3%, E-04-d2, E-03-d1, B-04-d1 61%) and move landed parts? Today's rule forbids it without an itemised entry.
11. Home charter publishing: should home charters go only in the inside file, or not be published at all?

## Method

1. Ten research agents each studied one angle:
   - what is in Genesis now;
   - canon and land law;
   - exterior style;
   - interior style;
   - homes;
   - business;
   - shopping;
   - manufacture;
   - infrastructure and circulation;
   - variation and storage.
2. A lead designer merged their reports into one design.
3. The 156 definitions were generated from the designer's assignment with an FNV-1a seed per parcel, and the checks above were run twice.
