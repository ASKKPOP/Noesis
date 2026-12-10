# viz-rs — the Grid Station View in Bevy (option C, D-V3-45)

The Grid Station View drawn by [Bevy](https://bevy.org) and compiled to WebAssembly for the
dashboard: the **crew-built Grid's outside** (D-V3-46, `/map`), and the earlier ring station in
orbit with its districts (`/worldmap/ring`). Fallbacks: the crew's three.js viewer (the iframe,
which also draws every room) and the three.js ring scenes (`orbital-station-scene.ts`, `district-scene.ts`).

| File | What it is |
|------|------------|
| `src/layout.rs` | Pure layout: parcel positions, render status, zone colours and signs, camera fit, picking geometry. A port of `orbital-layout.ts`, `zone-view.ts`, `grid-focus.ts`. |
| `src/scene.rs` | The Bevy scene: station, rings, modules, Moon & Mars, objects, pulses, camera, picking. Talks to the page through a command queue and a `Host`. |
| `src/district.rs` | The district level: same app, its own camera on render layer 1; lots arrive already laid out by `district-layout.ts`. |
| `src/crew_layout.rs` | Pure layout of the crew-built Grid: spine, hub, spokes, wing shells, one cell per parcel, exterior blocks, picking. A port of `crew-layout.ts`. |
| `src/crew_detail.rs` | The crew model's structure detail (ribs, plating, windows, antennas, dishes, radiators, ports, thrusters, trusses, beacons, conduits, hatches): each part's frame on the hull and its pieces. A port of `crew-detail.ts`. |
| `src/crew_forms.rs` | Each wing's module forms (boxes that share walls, D-V3-57), the blocks that clad a wing's shell (`hull_cells`) and hull finishes (D-V3-55): pure parts per exterior block, a port of the crew viewer's `blockForm`. |
| `src/crew.rs` | The crew-built Grid's outside: same app, its own camera on render layer 2, world at y = 60000; the crew viewer's look (panelled hull, window bands, procedural Earth, the detail as one merged mesh per primitive and finish); a click on a parcel reports its crew id (`onCrewPick`). WebGL2 draws one directional light in all: the crew view hides the ring station's while open, and its sun is the one shadow caster. Labels are billboards drawn by the page (`renderLabel`), kept 20 px tall; `crew_camera(name)` eases to the viewer's presets, and to any wing with `wing:<id>` ("wing" is the first). The wheel's limits are `camera_input::NEAREST` and `FARTHEST`, in station extents. |
| `src/web.rs` | wasm-bindgen exports used by `dashboard/src/components/worldmap/orbital-bevy.ts` (`set_crew_model`, `crew_close`, `crew_stats` for the crew view). |
| `fixtures/layout-parity.json` | Recorded from the TypeScript; `tests/parity.rs` replays it. |
| `fixtures/crew-parity.json` | The crew layout recorded from `crew-layout.ts` on Genesis and 150 generated models; `tests/parity.rs (mod crew)` replays it within 1e-6. |
| `fixtures/forms-parity.json` | The module forms recorded from the crew viewer (`node scripts/record-forms-parity.mjs <out>` in noesis-grid-builder); `tests/forms_parity.rs` replays it. Change `blockForm` → re-record → change `src/crew_forms.rs`. |
| `fixtures/genesis.json` | A copy of the published `/grids/data/genesis.json` (the crew's Genesis v1). |
| `tests/scene_smoke.rs` | Runs the real scene systems headless (no window, no GPU). |

## Rules

- **The layout is one definition.** Change `orbital-layout.ts` / `zone-view.ts` / `grid-focus.ts`
  → re-record the fixture (`cd dashboard && UPDATE_VIZ_PARITY=1 npx vitest run test/orbital-layout-parity.test.ts`)
  → change `src/layout.rs` in the same PR until `cargo test` passes. The same for the crew model:
  `crew-layout.ts` → `UPDATE_VIZ_PARITY=1 npx vitest run test/crew-layout-parity.test.ts` → `src/crew_layout.rs`.
  A newer published Genesis → copy it to `fixtures/genesis.json` and re-record.
- Bevy reports system-parameter conflicts (B0001) only when an app runs; the smoke test runs one.

## Build and test

Bevy 0.20 needs Rust ≥ 1.97.1. Docker pins everything (stage 0 of `docker/Dockerfile.dashboard`):

```bash
docker build -f docker/Dockerfile.dashboard --target viz-test .
docker build -f docker/Dockerfile.dashboard --target viz-out -o dashboard/public/viz .
```

With a local toolchain: `cargo test` (all tests) or `cargo test --no-default-features` (layout only, no Bevy).
