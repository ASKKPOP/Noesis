# Genesis guide features: how they are built — 2026-12-03

This page covers three additions to the public Genesis viewer at https://noesiis.com/grids/:

- a flat 2D guide map;
- a top-left guide panel with Genesis facts;
- a "Become a citizen of Genesis" strip.

It explains where each one lives, what data it reads, the rules it keeps, how it is tested, and how to rebuild and ship it.

| Feature | What it is | Builder PR |
|---|---|---|
| Guide map | A flat map of every hall and room, with search, a deck switch and zoom. It is a new page, `/grids/map.html`. | 81, 84 |
| Guide panel | A "Genesis · guide" bar at the top left of the 3D view. It opens a panel: purpose, law, population, power, crew, homes. | 83 |
| Citizenship strip | A slim strip at the top centre, with a step card: sign in, visit, then apply. It can be dismissed. | 82 |

## 1. How the pieces fit

The builder (`noesis-grid-builder`) generates everything as fixed code with no data inside. The pages read the Grid's data when they load in the browser. The Noēsis repo carries the generated pages in `docs/grids/`, and the guide container serves that folder at `/grids/`.

```mermaid
flowchart LR
  B[noesis-grid-builder<br/>guide-map.ts, guide-core.js, guide-ui.js<br/>guide.js, citizen-banner.js] -- crew CLI --> D[Noēsis docs/grids/<br/>index.html, map.html]
  C[crewd on land] -- SSH push --> H[host /grids/data/<br/>genesis.json, grids.json]
  D -- HTML --> W[Browser]
  H -- fetch data/*.json --> W
  A[api.noesiis.com open reads] -- panel only --> W
```

## 2. Files and size

All paths are in `noesis-grid-builder/packages/crewd/`. Line counts are at builder commit `556d61d`, before PR 84.

| File | Role | Lines |
|---|---|---:|
| `src/result/guide-map.ts` | Builds the map page. Exports `generateGuideMap`, `guideLayout`, `guideSearch`, `guideSign`. | 181 |
| `src/result/guide-core.js` | Pure layout: lays wings, halls and rooms flat at true metres. Also search and room signs. | 239 |
| `src/result/guide-ui.js` | Map drawing and controls: pan, zoom, deck switch, search box, legend. | 261 |
| `src/result/guide.js` | The top-left bar and panel (`GridGuide.mount`). | 366 |
| `src/result/citizen-banner.js` | The citizenship strip and step card (`citizenBanner`). | 95 |
| `test/guide-map.test.ts` | Layout, search, home privacy and the CLI, including property tests that print their seed. | 262 |
| `test/guide.test.ts` | Panel facts, the "not published yet" fallback, and text-only rendering. | 254 |
| `test/citizen-banner.test.ts` | Links, dismiss memory, and that no figures are shown. | 147 |

## 3. Guide map (`/grids/map.html`)

- **Command.** `npm run -s crew -- guide-map --out <file>` writes the page, or prints it to stdout without `--out`. The page is about 39 KB.
- **Data.** It fetches `data/genesis.json`, the same public file the 3D viewer reads, and never reads the inside file. Since builder PR 84 the file carries `model.rooms`. For each room that is not a home, it holds the sign and a count of parts by kind, with no positions and no other labels. The map names rooms and lists their contents from it (property P-PUBROOMS-01).
- **Layout.** `guideLayout(model)` lays each wing out flat around the hub and spine. Room sizes are to scale, but the gaps between wings are not. The deck switch (d1–d3) is at the bottom right.
- **Signs and search.** A room's name is its sign: the label of its `display_sheet` or `reception_desk`. `guideSearch` matches room ids, signs and part kinds.
- **Privacy rule.** A home (a residential parcel) belongs to its Nous. `guide-core.js` never shows a home's sign or contents, whatever the file holds. A test checks this with generated models.

## 4. Guide panel (top left of the 3D view)

- **Mount.** `generate.ts` inlines `guide.js`, then calls `GridGuide.mount(document.querySelector('.view'), data, { fetch })`. The bar stays closed until clicked, and embed mode skips it.
- **Sources.**
  - Power, crew and homes come from the Grid file.
  - Purpose, law and population come from the Grid's open API on `api.noesiis.com`: `/api/v1/immigration/info`, `/api/v1/system/map` and `/api/v1/grid/status`.
  - All three API endpoints answer requests from `noesiis.com` with a CORS allow header (checked 2026-12-03).
- **No mock values.** A figure without a source shows "not published yet". Text is set with `textContent`, never as HTML.
- **Stacking.** The open panel sits above the fixed citizenship strip (builder fix `690e0ed`).

## 5. Citizenship strip (top centre)

- **Mount.** `generate.ts` inlines the script and starts it with `citizenBanner(document, window)`. It never touches the 3D scene.
- **The path it explains.** It follows the real rules:
  - Nobody enters a Grid without a verified DID (D-V3-48).
  - Visit first, then apply.
  - Every registration goes through the Portal, and the Genesis Polis decides (D-V3-33, D-V3-35, D-V3-39).
- **Links.** It links only to pages that exist: Portal sign-in, the orbital world map, `/apply/genesis` and the Portal dashboard. The links live in one frozen table, `CITIZEN_LINKS`.
- **Dismiss.** The × button closes the strip, and the browser remembers that (`localStorage` key `noesis.citizenBanner.dismissed`).
- **Look.** Claude-style cream with a clay button, plus a dark-mode palette.

## 6. Rebuild and ship

```bash
cd ~/Programming/src/noesis-grid-builder && git pull --ff-only
npm run -s crew -- viewer    --out ~/Programming/src/Noesis/docs/grids/index.html
npm run -s crew -- guide-map --out ~/Programming/src/Noesis/docs/grids/map.html
```

Then:

1. Check both pages locally with the live public file in `data/`.
2. Open a Noēsis PR and merge it.
3. Announce on the session stack.
4. Run the guide deploy (the host pulls `main`).

> The guide panel links to the map. A "Flat guide map" link under the Grid name opens `map.html?grid=genesis` (builder PR 84).

## 7. What was checked before shipping

| Check | Result |
|---|---|
| Map page with the live Genesis file (commit `c64f46a`) | The map header reads "172 rooms · 156 in 6 wings, 17 halls", decks d1–d3. No console errors. |
| 3D viewer: strip and guide bar | The strip shows at the top centre. The bar at the top left opens the panel, and power reads 20.32 of 32.00 MW. |
| Panel API sources from `noesiis.com` | All three return 200 with `access-control-allow-origin: https://noesiis.com`. |
| Builder tests on the merged PRs | CI passed on PRs 81, 82 and 83 (2 of 2 checks each). |

Locally, the panel showed "not published yet" for law and population, because the API blocks `localhost`. On noesiis.com those rows read from the API.
