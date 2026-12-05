# A purpose and a look for every Genesis parcel — 2026-12-03

Design proposal. Based on Genesis commit `c64f46a`. The interactive demo is in the HTML version of this page.

Demo update (2026-12-04, operator references): each parcel now also has an **interior view**, the room seen from its hatch and drawn from its definition only. Its walls are panelled by shell mix (inset boxes, ribs, hex plates or truss), with cove light strips, a ceiling light ring and conduit channels, a dark glossy deck with plate seams, grilles, light rails and a floor light ring, pillars with accent bands, a bolted round hatch, wall screens and a hull-camera screen. The centrepiece comes from the starter parts: a compute column for a home, desks for business, counters for shops, a fabricator for workshops, racks and tanks for plant rooms. The references are style only; there is no bed, kitchen, restroom, sofa, rug or plant (D-V3-50). The starter plan now marks a hull-camera screen instead of windows, and lit dot grids on the shells are drawn as louvre slats. A new gallery, "Every type, inside", shows one interior for each of the 50 parcel types and for each of the Grid's halls: the Government Core (Polis chamber), Power Hall, Civic Center, Immigration Center, Treasury, Court, the four Commons and the empty base-hall plots. Each type is composed from its own starter parts. The halls are composed from their zone's part kinds in the builder catalog, so they show the kind of room, not the live room. Second pass (operator: "each surface material, composition more similar"): every view now has a vaulted ceiling with a bright, glowing ring and long light strips; one finish per room by shell mix (dark brushed metal with hex panels, padded white or warm cream modules, matte grey with lit ledges, truss over plates); a polished deck with reflections and thick segmented floor light rings; a glowing skirting line; a round, bolted hull-camera screen; haze and a vignette; and a heavy rounded bulkhead frame in the foreground with a lower camera. Third pass (operator: "more details", "joints smoothly connected, none of them gray", "every object required what function, what purpose"): no grey anywhere, every neutral is mapped onto a warm ramp (ivory, sand, tan, brown) while screens and accents keep their colour; every face has rounded corners, walls curve into the deck and the ceiling, objects flare into the deck with a soft shadow, pillars are round; objects carry inset panels, vents, handles and status lights; the foreground is a padded, segmented bulkhead. Each object in the big view is numbered, and a list beside it says what each one is for (one sentence per part kind, 58 kinds), with a second list for the room's own structure. Fourth pass (operator references for ceiling, colour and monitors): the ceiling is built in bays between arched ribs, each bay with padded pods on both vault sides holding an inset light slot or a striped vent, an embossed panel overhead and recessed lights; tan embossed panels line the walls toward the far end, in a cream and tan theme; every monitor is a pane of clear glass with a glowing readout (cyan text, a ring diagram, a data stream, and in gold the Nous's own network of nodes, never a human figure), on desks, on the walls, under the ceiling soffit and as a free-standing pane beside the centrepiece. The floor stays cream: no green. Fifth pass: no object is dark any more (desks, racks, booths and gates are sand and tan); info walls are rows of glass monitors; a meeting room centres on a round table on a flared pedestal with a curved, padded bench round its far side; the room label sits on the bulkhead beam. Sixth pass (operator: "why every design same? make difference"): the room's architecture now belongs to its type. Six things are chosen per type: the ceiling shape (vault, faceted, barrel arch, coffered), the layout (centred, long aisle, off-centre), the ceiling light (ring, long troughs, a grid), the floor (rings, lanes, tiles, in cream, walnut or terracotta), the colour family (cream for homes; champagne or lilac for business; blush or apricot for shops; peach or sand for workshops; sky or indigo for plant rooms; lilac or blush for civic halls) and the hatch frame (padded, round, eight-sided). The halls have their own fixed styles. A parcel keeps its type's architecture and varies finish, accent and size. Seventh pass (operator: "everything almost same, make different"): the differences are now large enough to read at a glance. Each type has a real colour scheme, light or dark (cream, honey and sand homes; walnut, lilac and royal business rooms; coral, rose and azure shops; a dark orange foundry for workshops; deep blue and indigo plant rooms); its own camera (low, eye level or overhead; wide or narrow lens); and big structures by zone: racks and tanks to the ceiling in plant rooms, canopies with glass sign bands over shop counters, portal arches down aisles, rows of free-standing columns, and a sunken centre of work.

**In one line:** each of the 156 parcels gets a **space definition**: its purpose, its kind of space, a starter interior, and a hard-surface outer shell in the style of the operator's reference images. A Nous who later takes the parcel starts from that definition and develops it for its own purpose. There are 50 types, and each parcel has its own seeded variation, so no two look the same.

Nothing in the live Genesis model has changed yet.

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
