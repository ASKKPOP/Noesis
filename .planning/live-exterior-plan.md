# Plan: the new exterior style in the live Grid Station View

Operator, 2026-12-04: "Yes, plan it" (after the report demo of wing exteriors and the station's centre went live,
PR 304). Source of the look: `.planning/research/genesis-space-definitions/EXTERIOR.md` and the report demo
(`demo.js` `wingKit`, `sideKit`, `drawCentre`).

## What the live view draws today (checked 2026-12-04 on the published file)

- **Spine sections** are shapes the viewer draws itself from their names (`builder/packages/crewd/src/result/scene.js`,
  about lines 275–320): radiators, the power plant sphere (r 26), the hub with collar lips, the operations ring (torus,
  R 48, tube 9) and the government core sphere (r 23 at 0.65 of its section) with a **glass cap**.
- **Wing modules** are `model.exteriors[wing].blocks`: boxes `{u, across, face, L, W, H, lit}`, drawn as plain boxes.
- **Wing and spine details** are landed parts of 12 kinds (`detail.ts`): 2,360 on the wings, 274 on the spine, 522 on
  the hub (744 `window_row`, now louvres; 616 `hatch`; plating bands, conduits, masts, dishes, fins…).

## The idea

Change **how the viewer draws** what is already landed; land nothing new. A block keeps its exact volume (L × W × H at
its place), and the viewer draws it in its wing's form inside that volume. The spine sections keep the model's radii
and centres. So:
- no published-shape change, no new part kind, no change to `genesis.json` → no `first` ok needed for the shape;
- the halls inside the spheres and the ring stay where `hall.ts` puts them.

Triple verification class: **C** (drawing only: no model, rule or data logic changes). Extra guard anyway: generated-
input property tests that every drawn form stays inside its block and clear of every hall (below).

## Steps

1. **Stack and branch.** Read the session stack (its own step); tell `first`: "viewer-only change in the builder:
   wing block forms and spine section shapes; no data or shape change; I will announce before publishing". Branch
   in a builder worktree.
2. **Hull skin.** `panelTexture` gives each wing its skin from the demo (`SKIN`): white plates with recessed channels,
   hex hardpoints and vent slats; C weathered dark, E gunmetal. Side walls keep the louvre bands.
3. **Wing block forms** (one function `blockForm(wing, block)`, instanced meshes for speed), each inside its box:
   - A: a white hab pod (cylinder along the wing) with an accent band;
   - B: a faceted (8-sided) armour pod with accent-lit seams;
   - C: a stack of colour-coded containers filling the box, red position lights on top;
   - D: banded cylinder modules end to end;
   - E: an armoured dark hall with amber edge lights, glowing heat vents and a fan radiator on top;
   - F: a tank bundle and radiator fins inside the box.
   `lit` keeps its meaning as a status strip's brightness (never a window).
4. **Spine sections**, model sizes kept:
   - government core: a layered disc of stepped decks and four docking arms, all on the hub side of the sphere
     (x below the sphere's front), so nothing enters the sphere or the Immigration Center; the **glass cap goes**
     (no windows, D-V3-50);
   - operations ring: an armoured torus (panel bands, amber running lights) with three lit sections at the angles
     `hall.ts` gives the Civic Center (0°), the Court (`COURT_ANGLE`) and the Treasury (`TREASURY_ANGLE`), read from
     the model constants, and four spokes at 45° between them;
   - hub: dark docking collars at the wing joins and service block clusters, clear of the hub hall and the Commons;
   - power plant: four solar racks on struts, clear of the sphere.
5. **Tests** (builder): property tests with generated inputs, 1,000 cases × 2 seeds, seed printed:
   P-VIEW-01 every block form lies inside its block box; P-VIEW-02 the lit ring sections sit at the model's hall
   angles; P-VIEW-03 no core deck, arm, rack or hub block intersects a sphere, the ring tube's hall boxes or the hub
   hall. Each test shown to fail once on purpose. The existing viewer tests (no external loads, labels, halls) pass.
6. **Look before publishing.** Run the local preview; screenshot one parcel per wing, every spine section and the
   inside of each hall; send them to the operator; publish only on the operator's word.
7. **Publish.** Stack read as its own step; announce "starting"; `crew publish genesis`; check the live open file
   (unchanged model, same commit content), `/grids/map` loads with no console error, the inside file still answers
   401, all twice; announce "done, host free".
8. **Docs.** Wiki page for the Grid Station View look (with its Mermaid diagram) and a decision entry for the wing
   styles; the task log; the report's "Where it stands".

## Open questions for the operator

1. The 616 hull **hatches** on the wings, spine and hub: the "no doors" rule was for rooms. Keep the outer hatches
   (where craft and crews dock), or draw them as plain plating too?
2. Parts that need **new landed kinds** (solar arrays on wings, gantry cranes, robot arms, cargo clamps standing
   outside a block): later, with step 4 (it changes the published shape and waits for `first`'s ok).

## Not in this plan

Rooms (they wait for the Building Act), any new parcel or hall, any change to the model or the checker.
