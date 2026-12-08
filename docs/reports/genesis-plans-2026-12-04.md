# Genesis plans: the live exterior style, and moving wing F's plant to the centre — 2026-12-04

For the operator to check. Nothing below is built.

**In one line:** two plans. **A** draws the new exterior style in the live Grid Station View without changing any data. **C** moves wing F's 12 plant rooms into four straight modules round the power plant, rooms unchanged; it waits for the first Mac's ok on the published shape (asked, message #387).

## 1. What the operator decided (2026-12-04)

| Question | Decision |
|---|---|
| Wing F's plant: stay as public plant, move to the centre, or a hybrid? | **Move to the centre** (option 2). |
| Wing F once its plant has moved | **Wing F stays**; its 12 parcels are empty shells with no offer and no zone until the Polis zones them (D-V3-40). **Overridden 2026-12-08:** Wing F reopened (2026-12-08, operator: "open wing F's closed rooms and keep going building"; D-V3-54): its nine rooms have zone kind infrastructure again and are fitted out (crew pass 25, Genesis `04049e4`, 0 failed of 2,595; 127 definitions). |
| Ids of the moved rooms | **New ids** P-01-d1 … P-04-d3, with an old-to-new table; wing F keeps the F ids. |
| The Life Support Watch | **Stays with the plant**, in its module. |
| The 616 outer hull hatches | **Stay**, drawn as flush, low-key docking hatches. |

Already true in the live model: every public, government and police space is in the centre (the Polis chamber and the four Commons in the hub; the Civic Center with the Police desk, the Court and the Treasury on the operations ring; the Immigration Center and the Power Hall in their spheres; the eight base halls round the hub).

## 2. Plan C: moving wing F's plant to the centre

```mermaid
flowchart LR
  F[Wing F: 12 plant rooms] -->|moved unchanged| M[4 plant modules round the power plant]
  M --> P1[P-01: 3 decks]
  M --> P2[P-02: 3 decks]
  M --> P3[P-03: 3 decks]
  M --> P4[P-04: 3 decks]
  F -->|stays| E[Wing F: 12 empty shells, no zone until the Polis zones them]
```

The HTML version draws today and the proposal in 3D.

**Why straight modules, not a ring:** a 107.5 m room on a 70 m ring would sit about 20 m off flat, more than its hull is deep; a ring that keeps it flat would need about 360 m radius, larger than the wings. Straight modules keep every room flat and its exact size, so its interior moves unchanged.

**Where they sit** (builder model sizes): along the power plant section from −392 to −284.5 m, clear of the power sphere (radius 26 m at −420 m) and the Power Hall; each module 22 to 39.5 m from the spine axis, one at each quarter turn; three decks each.

| Old id | New id | Room | Where |
|---|---|---|---|
| `F-01-d1` | `P-01-d1` | Reserve Vault | module 1 · deck 1 (outer floor) |
| `F-01-d2` | `P-01-d2` | Air Plant | module 1 · deck 2 |
| `F-01-d3` | `P-01-d3` | Fluid Loop Station | module 1 · deck 3 (inner) |
| `F-02-d1` | `P-02-d1` | Fluid Loop Station | module 2 · deck 1 (outer floor) |
| `F-02-d2` | `P-02-d2` | Water Works | module 2 · deck 2 |
| `F-02-d3` | `P-02-d3` | Spares and Logistics Depot | module 2 · deck 3 (inner) |
| `F-03-d1` | `P-03-d1` | Wing Substation | module 3 · deck 1 (outer floor) |
| `F-03-d2` | `P-03-d2` | Data Hall | module 3 · deck 2 |
| `F-03-d3` | `P-03-d3` | Air Plant | module 3 · deck 3 (inner) |
| `F-04-d1` | `P-04-d1` | Data Hall | module 4 · deck 1 (outer floor) |
| `F-04-d2` | `P-04-d2` | Reserve Vault | module 4 · deck 2 |
| `F-04-d3` | `P-04-d3` | Life Support Watch | module 4 · deck 3 (inner) |

| Step | What | Check | State |
|---|---|---|---|
| 1 | The operator's answers. | | **Done** |
| 2 | Ask the first Mac: published-shape change; zone value for an unzoned parcel; where the id table goes. | Their written ok on the stack. | **Waiting** (#387) |
| 3 | Builder model: plant modules, new ids and addresses, energy areas, checker rules. | Triple verification, class A: TLA+, Lean, generated-input tests at 10 seeds. | Not started |
| 4 | Crew round: move the 12 rooms as they are; rebuild their hull parts on the modules. | Each room's part count the same before and after; checker 0 failed; verify twice. | Not started |
| 5 | Viewer: modules and spokes. | Preview screenshots before publishing. | Not started |
| 6 | Grid side (first Mac): registry and links follow the new ids. | Publish order agreed on the stack. | Not started |
| 7 | Publish; live checks twice; wiki, reports, task log. | | Not started |

## 3. Plan A: the new exterior style in the live Grid Station View

The viewer draws what is already landed in a new way: each exterior block keeps its exact volume and is drawn in its wing's form (A hab pod, B faceted armour pod, C container stack, D banded cylinders, E armoured hall, F tanks and fins); the spine sections keep the model's sizes and take the new centre shapes; the glass cap on the government core goes; the outer hull hatches stay, flush. No new data, no new part kind, no shape change.

| Step | What | Check |
|---|---|---|
| 1 | Read the stack; tell the first Mac it is drawing only. | No deploy of theirs in progress. |
| 2 | Hull skin per wing. | Side walls keep their louvres. |
| 3 | Wing block forms inside their boxes. | Generated-input test, 1,000 cases × 2 seeds. |
| 4 | Spine sections (and the plant modules once C is built). | Ring sections at the model's hall angles; nothing enters a hall. |
| 5 | Local preview screenshots to the operator. | Published only on the operator's word. |
| 6 | Publish; live checks twice. | Announced on the stack. |
| 7 | Wiki, decision entry, task log. | |

**State (2026-12-05): plan A is built and published.** Builder PR 105; tests P-VIEW-01..03 (1,000 cases × 2 seeds each, each shown to fail), full builder suite 687 passed twice; the live page changed by plan A only (its scene.js swapped, proven byte for byte). Wing E's halls still read light grey in full sun; a darker gunmetal needs a shader change. C still waits for the first Mac.

## 4. What waits on whom

| Item | Waits on |
|---|---|
| Plan C, step 2 onward | The first Mac's ok (#387). |
| Plan A | The operator's go-ahead. |
| Rooms in the live station (themes, no doors) | The Building Act, written together after the operator confirms the designs. |
