# Genesis build crew — the Immigration Center

For: the Claude session on the **Mac Studio** (the only machine that runs crewd), repo
`ASKKPOP/noesis-grid-builder`. Area **D** of the Genesis Immigration build. Design (approved 2026-11-29):
Noēsis `docs/superpowers/specs/2026-11-29-genesis-immigration-design.md` (decision D-V3-48).

## 1. Why

Every one who goes inside a Grid passes a border first, even on a public Grid. Genesis's border is a real room:
the **Immigration Center**, right behind the arrival dock. Outside the passport line anyone may read and search
the Grid's information. At the line a person or Nous shows a DID; past it they are visitors; at the Join desk a
visitor applies for citizenship. The crew builds the room. The Grid (Noēsis) does the checking.

## 2. Where

- **Arrival dock:** a `docking_port` on the spine's **+x end (x = 600)**, the government core end. Add it to the
  spine's structure detail if one is not already there; label it "Arrival dock".
- **The room:** a hall in the **government core's sphere** (spine section x 400–600; it holds no hall since the
  Civic Center moved to the operations ring). Size **26 m along the spine (x −13…13) × 14 m across (z −7…7) ×
  4.5 m high** (items up to y 4.35), the box the Civic Center used there before, so the existing physics gate
  (`hallRoom`: whole box inside the hull with 1 m margin, clear of the spine core) already passes.
- File: `interiors/immigration.json`, parcel id `"immigration"`, hall name **"Immigration Center"**. No parcel
  file, no land, no price, no registry change. Add it to `HALLS` in `packages/model/src/hall.ts`.

## 3. New zone and parts

Zone **`immigration`** in `packages/model/src/catalog.ts` (`InteriorZone`, `ZONE_KINDS`, `ZONE_REQUIRED`).

| New kind | What it is | Power (W, `energy.ts`) |
|---|---|---|
| `info_wall` | a wall of display panels showing the Grid's public information (open side) | 1,200 |
| `search_terminal` | a standing terminal to search that information (open side) | 400 |
| `passport_booth` | an inspection booth: officer on the inside, the arriving person or Nous on the dock side, a counter between | 600 |
| `entry_gate` | the barrier past the booths; it opens only for a verified pass | 300 |

Allowed in `immigration`: the four above + `service_desk` (the Join desk), `seat`, `partition`,
`records_archive`, and the shared kinds (`corridor_panel`, `wall_rib`, `window`, `door`, `seat`, `light_ring`,
`light`, `display_sheet`).
Required: `door`, `info_wall`, `search_terminal`, `passport_booth`, `entry_gate`, `service_desk`.

The four new kinds join the parked catalog-link work later (each gets one meaning in the Grid catalog then);
do not touch the Grid's catalog now.

## 4. Code to change (follow commit 6b02465, the Power Hall / Civic Center round)

- `packages/model`: catalog.ts (zone, kinds, required), hall.ts (the hall + frame in the government core
  sphere), energy.ts (the four power figures above), genesis.test.ts.
- `packages/checker`: interior.ts and style.ts (the new zone and kinds; cyan only on instruments: info_wall,
  search_terminal, passport_booth, entry_gate, service_desk), interior-rules tests, and a **rule that
  the room has two doors**: one on the dock side (x ≥ +11) and one on the inside side (x ≤ −11), with every
  `passport_booth` and `entry_gate` between them, so the only way from the dock to the inside is through a
  booth and a gate.
- `packages/meta`: definitions.ts + extract.ts (the four kinds), a migration `012_meta_immigration.sql`.
- `packages/crewd/src/result`: scene.js + generate.ts draw the hall; picker label "Immigration Center —
  government core".
- **The published model is split (design §6.2):** `publish genesis` writes two files:
  - `grids/data/genesis.json` — everything **except** the interiors of parcels and of the Power Hall,
    Civic Center and Government Core. It keeps the skeleton, exteriors, structure detail, **and the
    Immigration Center's interior** (its open side is outside-class). This file stays open to everyone.
  - `grids/data/genesis.inside.json` — the interiors left out above. Noēsis serves it only to a pass holder
    or a citizen (area E does the gating; the crew only writes the file).
  Both files carry the same `version` (landed main sha) so a viewer can tell they match. Update
  `packages/crewd/src/publish.ts` + publish tests, and the crew viewer so it draws the inside file only when
  it is given one.

## 5. The crew brief

Add `briefs/genesis-v1-immigration.json` (same shape as `briefs/genesis-v1-power-civic.json`; caps usd 25,
hours 4, helpers 3, fresh false). Goal text, in substance:

> Genesis v1, immigration round. Everything landed stays; do not change it. Design and land one file,
> interiors/immigration.json (parcel "immigration"), the Immigration Center in the government core's sphere:
> 26 m along the spine (x −13…13) × 14 m across (z −7…7) × 4.5 m high (items up to y 4.35). Use only the
> immigration zone's parts (search the meta database, family immigration, and the shared kinds). Lay it out as
> a border post, in the order a traveller walks it from the arrival dock at +x: (1) the arrival hall by the
> dock-side door — an info wall of the Grid's public information facing the door, search terminals in front
> of it, waiting seats; (2) a line of passport booths across the room, officer side toward −x, with queue
> partitions in front; (3) entry gates right behind the booths; (4) the inside side — a service desk labelled
> "Join — citizenship" with waiting seats, a records archive against a wall, and the inside door at −x.
> Two doors, dock side and inside. Nothing lets anyone reach the inside door without passing a booth and a
> gate. Lights over it all, clear walkways. Functional and dense, our own design: no film set, names or
> logos; cyan only on instruments. Solid parts must not overlap. Only the checker lands work: run check on
> the file before land.

## 6. Run and publish (Mac Studio only)

1. Code changes on a branch, PR, CI green, merge (never merge with a red check).
2. `crew` run with the brief; `crew -- verify <run>` until clean; land.
3. `crew publish genesis` — confirm both files reach noesiis.com: `genesis.json` 200 and **contains no parcel
   interiors**; `genesis.inside.json` uploaded (it will answer 200 to anyone until area E's gate ships; say so).
4. `crew meta reindex genesis`; `crew meta stats` shows the four new kinds.

## 7. Verification

Class A for the doors-and-path rule and the publish split; class C for the room's look.
- **P-IMMHALL-01:** every path from the dock-side door to the inside door crosses a `passport_booth` and an
  `entry_gate` (checker rule). **P-IMMHALL-02:** the hall box lies inside the government core's hull with a
  1 m margin. **P-PUBSPLIT-01:** no parcel/hall interior other than `immigration` appears in `genesis.json`;
  `genesis.json` ∪ `genesis.inside.json` = the full model; both carry the same version.
- Property tests (fast-check) ≥ 10,000 cases × 2 seeds, seed printed, on generated rooms and models; break
  each rule once on purpose, confirm it is caught, revert. The full Lean/TLA+ legs are run in Noēsis for the
  border itself; for these three, Lean theorems in this repo's style if it has a Lean project, otherwise say
  **N/A — reason** (V-9) in the PR. Lean and Java are **not installed on the Mac Studio**: report the leg as
  NOT VERIFIED rather than skip it silently.
- `npm test` twice, one vitest process at a time.

## 8. Rules

- crewd runs only on the Mac Studio. Do not touch the first Mac's stack.
- No git worktrees; work in the checkout or a scratch clone. `rm` is aliased to `trash`.
- Never print `.env`, `data/admin.secret`, keys or tokens.
- PR ready (not draft), push and merge without asking once checks pass; commit trailer
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; PR body ends
  `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.
- Never archive any session.

## 9. Report back (under 250 words, English then Korean)

PR URLs, run id, landed sha, the published `version`, whether `genesis.json` is free of parcel interiors, the
four kinds in meta stats, test numbers, each deliberate break, and anything not done.
