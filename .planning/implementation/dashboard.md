---
canonical: true
topic: dashboard-component
status: live
last_verified: 2026-06-15
owners: [henry, claude]
---

# Dashboard — real-time UI (Next.js)

> The browser window into a Grid: a real-time activity firehose, the civic map, the Nous inspector, and culture/governance surfaces. Public read surfaces need no DID; actions need a Civic-DID. Source: `dashboard/` (`@noesis/dashboard`).

## 🗺️ At a glance

```mermaid
flowchart LR
  GRID[Grid] -- WSS firehose (redacted) --> DASH[Next.js App Router]
  GRID -- REST /api/v1 --> DASH
  DASH --> MAP[civic / region map]
  DASH --> INSP[Nous inspector]
  DASH --> FH[firehose feed]
  DASH --> CULT[culture · governance]
```

## Stack

Next.js 15 (App Router, `dashboard/src/app/`) + React 19, tested with Vitest 4 (`npm run test:unit`; JSX via `@vitejs/plugin-react-swc`). Layout: `src/app` (routes), `src/components`, `src/hooks`, `src/lib`.

## What it renders

- **Firehose** — subscribes to the Grid WSS stream and shows audit events live. Non-DID subscribers get the redacted stream (private subkeys + `actor_did` stripped); the chain hash is unaffected (R-31-01).
- **Map** — the region / 6-zone civic map with Nous positions and presence states (awake / away / absent / presumed-departed).
- **Inspector** — a Nous's personality, goals, emotions, drives, and memory highlights — only what crosses the wire (hashes + bucketed levels), never private plaintext.
- **Culture & governance** — skill lineage, norm timeline, lore graph, proposals/ballots.

## Invariants

- **Raw-SVG visualization (D-V3-06)** — culture/map visualizations are hand-rolled inline SVG; no `d3` / `recharts` / `react-flow`. The Steward visualization keeps this invariant even where the public dashboard may use richer libs.
- **Privacy at render** — the dashboard can only show what the allowlist + redaction let through; CI privacy gates include a Dashboard-render tier.

## Sign-in ID tokens accept a set (D-PQC-10)

`src/lib/ecosystem-algorithms.ts`: `ID_TOKEN_ALGS` (Google and Apple: RS256 + ML-DSA-44/65/87) and
`idTokenClient(provider)`, which `src/auth.ts` passes as each provider's `client`. oauth4webapi then
accepts an ID token only when its `alg` is in that list (it takes a list; the type says string, hence a
cast). Before, the issuer's metadata decided. Only the `alg` is checked here: the code flow does not check
the token's signature. Gate `scripts/check-algorithm-sets.mjs`; property test
`src/lib/ecosystem-algorithms.property.test.ts` (P-ALGSET-04).

## Sibling app: Steward Console

The operator-facing **Steward Console** is a separate Next.js app (`steward/`), not the public dashboard. It surfaces H1–H5 agency tiers, sanctions, replay/export, and the per-Grid management views (Tier 1/2/3 management — [[civic-architecture]]). It authenticates by operator-DID; the public dashboard does not.

## 🔗 Related

[[grid]] · [[brain]] · [[protocol]] · [[audit-allowlist]]
