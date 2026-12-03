# What is full in Genesis, and why growth needs new space — 2026-12-03

Measured at commit `c64f46a` (live).

**In one line:** Genesis has no empty *places* left. All 156 parcels already have a room built, and the outside of every wing is about three-quarters covered. More citizens, firms or shops need more places, and places can only come from new space: a new deck or new halls. The rooms themselves are *not* full: there is still open floor inside them.

> **Correction.** Earlier I said "the rooms are near full". Measured properly, that is wrong.
>
> - A typical non-home room uses about 39% of its floor, even after counting the walking aisles around every part.
> - Only 3 of 84 rooms use 70% or more.
>
> The crew's passes added less each time because they were kept light: append only, low power, and aisles of at least 1.5 m. The floor did not run out.

## 1. Four things, four different answers

| What | Measure | State |
|---|---|---|
| Places (parcels) with a room | 156 of 156 (72 homes, 84 work/shop/plant) | **Full.** No empty parcel is left for a newcomer. |
| Wing outside faces covered by buildings | 74–80% | **Practically full.** Of 156 spots tried for a 1.4 m service hatch (3 per wing section), only 2 fit. |
| Room floor used, aisles counted (median) | 39% (range 22.5–73.8%) | **Not full.** |
| Power drawn of usable | 20.32 of ~28.4 MW | **Room left.** The plant makes 32 MW, but without radiators, heat caps usable draw near 28.4 MW. |

## 2. Why "new space" and not "more inside"

A parcel is a *place*: one firm's office, one shop, or one home. Adding desks to an office makes that office bigger, but it does not make room for a second firm. Growth means new citizens who need homes and new firms that need offices. Each needs its own parcel, and all 156 are taken.

```mermaid
flowchart TB
  G[Genesis grows: new citizens, new firms] --> N{Free parcel?}
  N -- "no: 156 of 156 taken" --> S[New space]
  S --> A["(a) fourth deck d4: 52 new parcels<br/>A, D 12 each · B, C, E 8 each · F 4"]
  S --> B["(b) new commons/civic halls<br/>in the hub or along the spine"]
  A --> L[Grid side first: parcel registry and land law]
  B --> L
```

- **(a) A fourth deck.** Adds one new parcel per wing section, 52 in all: 24 homes in A and D, and 28 work places in B, C, E and F. It changes the parcel set the Grid registers and sells under land law.
- **(b) New commons or civic halls.** Adds shared public rooms, owned by nobody, in the hub or along the spine. These are not homes or offices.

Both change the Grid's parcel registry and land law, which the first Mac maintains, so I asked there first (stack #218).

## 3. Room floor used, all 84 non-home rooms

How the floor is measured:

- Each part standing on the floor is widened by 0.75 m on every side (half the 1.5 m aisle) and drawn on a 25 cm grid.
- Wall parts (doors, lights, windows, signs, pipes) are left out.
- Homes are not measured, because they belong to their Nous.

| Floor used | 20–30% | 30–40% | 40–50% | 50–60% | 60–70% | 70–80% |
|---|---:|---:|---:|---:|---:|---:|
| Rooms | 14 | 30 | 25 | 10 | 2 | 3 |

| Zone | Rooms | Median used | Fullest |
|---|---:|---:|---|
| Manufacture (E) | 24 | 48.1% | E-06-d2 73.8%, E-04-d2 70.6%, E-07-d2 70.3% |
| Shopping (C) | 24 | 40.9% | |
| Business (B) | 24 | 36.5% | B-04-d1 61.1% |
| Infrastructure (F) | 12 | 29.9% | |

## 4. Wing outside faces

| Wing | Inner face | Outer face |
|---|---:|---:|
| A | 73.6% | 78.7% |
| B | 73.5% | 78.3% |
| C | 73.5% | 79.6% |
| D | 73.7% | 79.7% |
| E | 73.7% | 78.6% |
| F | 73.5% | 78.1% |

The uncovered rest of each face is spoke clearance, edges, and the gaps between buildings.

## 5. What can still grow without new space

- **Room contents.** 81 of 84 non-home rooms use less than 70% of their floor, so they can take more parts. The emptiest:
  - plant rooms F-03-d2 (22.5%), F-01-d3 (23.4%) and F-03-d3 (24.6%);
  - offices B-08-d2 (25.2%) and B-05-d2 (25.8%).
- **Power.** About 8 MW of usable draw is left.
- **Not possible without new space:** new homes, new offices or shops, and more buildings on the wing faces.

## 6. How this was measured

The numbers come from the Genesis model at `c64f46a`:

- `parcels/*.json` for floor sizes;
- `interiors/*.json` for the parts in each room;
- `exterior/*.json` for the buildings on each wing face (L × W, divided by wing length × width);
- `structure/wings/*.json` for the wings.

The hatch count comes from re-running the hull fit test on this commit: 3 spots per section, 156 in all, of which 2 fit (one each on wings A and B).

The floor measure is an estimate. It treats every part as an upright box, turned by 90° where needed, and ignores clearance beyond 0.75 m.
