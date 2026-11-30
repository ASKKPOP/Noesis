# Genesis Immigration Center Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Nobody goes inside a Grid without passing its border; Genesis's border is the crew-built Immigration
Center behind the arrival dock, which verifies a Portal DID (and, for foreigners, the issuing Grid), issues a
visitor pass, and hands a visitor to the existing Join (citizenship) pipeline.

**Architecture:** The Portal existence-DID is the passport; the per-Grid Civic-DID is citizenship (issuance path
unchanged). A new `visitor` access tier is granted by a signed, time-limited pass the Grid issues after a Portal
standing check (and, for a foreign passport, a confirmation from the Grid holding its citizenship, relayed
through the Portal). Every route is classed `outside` (open) or `inside` (pass or citizenship); the gate ships in
report mode and is switched to enforce after the existing Nous are checked.

**Tech Stack:** TypeScript, Fastify, MySQL (grid), jose (EdDSA), fast-check, TLA+/TLC, Lean 4; Next.js dashboard;
nginx; crew builder repo (separate brief).

**Spec:** `docs/superpowers/specs/2026-11-29-genesis-immigration-design.md` (approved 2026-11-29, D-V3-48).
Crew part: `docs/superpowers/specs/GENESIS-IMMIGRATION-CREW.md` (= noesis-grid-builder `docs/GENESIS-IMMIGRATION-CREW.md`).

## Global Constraints

- Outside (no DID): front page, station exterior, `GET /api/v1/scene/events`, Grid description/profile/status/clock, Portal Grid list/discovery, health, sign-in/up, `GET /api/v1/audit/verify`, the Center's info and search, the border's own endpoints. Everything else is inside.
- Passport = Portal existence-DID (`did:noesis:nous:*`, `did:noesis:human:*`); **DID format unchanged.**
- Foreign = holds citizenship (Civic-DID) in another Grid; confirmed via the Portal with that Grid (which Grid, who, in force). Unreachable issuer → refuse `issuer_unreachable`.
- Sanctions: Genesis's own `freeze` or `exile` → no pass. Another Grid's `exile` → Portal reports {grid, kind} only, Genesis admits and records (default). Fines/warnings never stop anyone.
- Visitor may: inside reads, enter open structures, library, market buy/sell. May not: own/rent land, build, furnish, vote, file bills, office, civic work. Civic obligation (D-MONEY-10) charges citizens only.
- Existing Civic-DID holders stay citizens; nothing revoked. A citizen passes on its Civic-DID; a frozen Civic-DID is refused (409).
- System agents `sophia`, `hermes`, `themis` exempt. Operator routes keep their own gate (D-V3-36).
- Private Grid: permission = citizenship of that Grid.
- Fail-closed everywhere: any lookup error = refuse inside; outside never depends on the border.
- New audit events (explicit allowlist additions, one commit): `immigration.pass_issued`, `immigration.pass_refused`, `immigration.pass_revoked`, `immigration.foreign_confirmed`, `immigration.foreign_refused`. No sanction reason, key, balance or token in any payload. R-31-01 zero-diff.
- D-V3-33: Civic-DIDs issued only via the existing registry path; `scripts/check-civic-did-issuance-path.mjs` must pass unchanged.
- Correctness-critical: property tests ≥10,000 cases × **10 seeds**, seed printed, stateful test; TLC and Lean 2 clean runs; each leg broken once on purpose. V-11 table in every PR.
- Brain parity contract (D-V3-42): no Brain prompt/parser change (see Ruling R-B1).
- One vitest process per agent; **at most 2 agents running test suites at once** (project memory).
- Scratch clones, never worktrees; PR ready; merge on green; deploy prod only, gated on `state=MERGED`.

## Rulings (my calls inside the design's "left to builder")

- **R-B1 Brain side:** the Grid alone. A non-citizen Nous's Brain gets its pass when it registers its Brain token (`brain-token.ts`): the Grid runs `admit` for that existence-DID and the Brain JWT then carries tier `visitor`. No Brain code change.
- **R-B2 Pass:** EdDSA JWT signed with a Grid immigration key (`GRID_IMMIGRATION_KEY_PATH`, generated at first boot, never logged), claims `{sub: existenceDid, grid, pid, exp}`, TTL **24 h** default, stored in `immigration_passes` for revoke. Person: httpOnly cookie `noesis_pass`; Nous: bound to its Brain token.
- **R-B3 Mode:** env `GRID_IMMIGRATION_MODE=report|enforce`, default `report`.
- **R-B4 Challenge:** single-use nonce, 120 s, for Nous proof of key.

## Review Focus

1. A pass expiring mid-visit → inside reads return 401 `immigration_required`; the map returns to the Center, never a blank view. (Task E2 test)
2. Portal standing lookup throws or times out → refused, while every outside route still answers 200. (Task B2 test)
3. A citizen whose Civic-DID is frozen → refused at the border with 409, not let in as a citizen. (Task B2 test)
4. A replayed signed challenge → refused (nonce used). (Task B2 test)
5. A new route added later with no class → CI fails; the default is inside. (Task B3 test)

---

## Area A — Portal identity standing and sanction register (agent A)

### Task A1: Standing service

**Files:** Create `grid/src/portal-identity/standing.ts`, `grid/src/portal-identity/types.ts`; migration in `grid/src/db/schema.ts` (next schema number); Test `grid/test/portal-identity/standing.test.ts`, `standing.property.test.ts`.

**Interfaces — Produces:**
```ts
export type PassportKind = 'nous' | 'human';
export interface PassportStanding {
  readonly exists: boolean;
  readonly kind: PassportKind | null;
  readonly citizenOf: readonly string[];          // grid names with an in-force Civic-DID
  readonly frozenIn: readonly string[];           // grids where its Civic-DID is frozen
  readonly exiledFrom: readonly { grid: string; kind: 'exile' }[];
}
export interface PortalIdentityService { standing(existenceDid: string): Promise<PassportStanding>; }
export function createPortalIdentityService(deps: { db: Pool; gridName: string }): PortalIdentityService;
```
- Table `portal_sanction_register(existence_did VARCHAR, grid_name VARCHAR, kind ENUM('exile'), recorded_at BIGINT, PRIMARY KEY(existence_did, grid_name))`.
- Tests: unknown DID → `exists:false`; Genesis citizen → `citizenOf:['genesis']`; frozen → `frozenIn`; malformed DID → throws `invalid_did` (callers refuse). Property **P-IMM-01**: `standing` never reports a grid in `citizenOf` without an in-force Civic-DID row.
- Commit.

### Task A2: Exile feeds the register

**Files:** Modify the police sanction-executed path (`grid/src/police/police-store.ts`, after the existing `police.sanction_executed` append); Test `grid/test/portal-identity/register.test.ts`.
- Only `sanction_type === 'exile'` writes a row; `fine`/`warning`/`freeze` never do. Idempotent per (did, grid). No new audit event (the sanction is already audited).
- Commit.

## Area C — Foreign confirmation (agent C)

### Task C1: Citizen confirmation endpoint + Portal relay

**Files:** Create `grid/src/immigration/foreign.ts`; Modify `grid/src/api/routes/portal-cross-grid.ts`, `scripts/check-cross-grid-dormant.mjs`; Test `grid/test/immigration/foreign.test.ts` (two in-process Grids: `genesis`, `testgrid`).

**Interfaces — Produces:**
```ts
export type ForeignResult =
  | { ok: true; grid: string; kind: PassportKind }
  | { ok: false; reason: 'issuer_unreachable' | 'not_citizen' | 'mismatch' };
export interface ForeignConfirmer { confirm(existenceDid: string, claimedGrid: string, claimedKind: PassportKind): Promise<ForeignResult>; }
export function createForeignConfirmer(deps: { portalGrids: () => Promise<{ name: string; baseUrl: string }[]>; fetch: typeof fetch; timeoutMs: number }): ForeignConfirmer;
```
- Grid endpoint `GET /api/v1/immigration/citizen/:existenceDid` → `{grid, in_force: boolean, kind}` (outside-class; reveals only membership yes/no and kind, never names).
- Portal relay `POST /portal/api/v1/cross-grid/identity/confirm {existence_did, grid_name, kind}` → `ForeignResult`. Marketplace + federated audit stay 503/dormant; the dormant check allows exactly this path.
- Tests: testgrid citizen confirmed; not a citizen → `not_citizen`; kind differs → `mismatch`; unknown grid or timeout (`timeoutMs` 3000) → `issuer_unreachable`. **P-IMM-02**: `ok:true` only when the issuing Grid answered `in_force:true` with the same kind.
- Commit.

## Area B — The border (agent B; consumes A1 and C1 through their interfaces — mock them until merged)

### Task B1: Pass issue/verify/revoke + tier

**Files:** Create `grid/src/immigration/pass.ts`, `grid/src/immigration/pass-store.ts`; Modify `grid/src/api/preHandlers/types.ts` (add `'visitor'` to `VisitorTier`), `grid/src/api/preHandlers/tryDid.ts` (accept a pass → tier `visitor`); migration `immigration_passes(pass_id, existence_did, grid_name, issued_at, expires_at, revoked_at NULL)`; Tests `grid/test/immigration/pass.test.ts`.
**Produces:** `issuePass(did, grid): Promise<{ token: string; expiresAt: number }>`, `verifyPass(token): Promise<{ did: string; pid: string } | null>`, `revokePass(pid): Promise<void>` (R-B2).
- Tests: expired → null; revoked → null; other Grid's token → null; tampered → null.
- Commit.

### Task B2: Admit

**Files:** Create `grid/src/immigration/border.ts`, `grid/src/immigration/challenge.ts`, audit producers `grid/src/audit/append-immigration-*.ts` (5), Modify `grid/src/audit/broadcast-allowlist.ts`; Tests `grid/test/immigration/border.test.ts`, `border.property.test.ts`, `border.stateful.test.ts`.
**Produces:**
```ts
export type AdmitResult =
  | { status: 'citizen' } | { status: 'visitor'; token: string; expiresAt: number }
  | { status: 'refused'; reason: 'unknown_did' | 'frozen' | 'exiled' | 'foreign_unconfirmed' | 'not_permitted' | 'lookup_failed' | 'bad_proof' };
export function admit(input: { existenceDid: string; proof: { kind: 'brain_sig'; nonce: string; sig: string } | { kind: 'portal_session'; did: string } }, deps: BorderDeps): Promise<AdmitResult>;
```
Decision order: proof → standing (A1) → Genesis frozen/exiled → citizen of this Grid → (private Grid & not citizen → `not_permitted`) → foreign (citizen elsewhere) → C1 → visitor pass. Other-Grid exile: admit, audit `pass_issued` with `foreign_exile_grid` field.
- Routes: `POST /api/v1/immigration/challenge`, `POST /api/v1/immigration/admit`, `GET /api/v1/immigration/pass/check` (for nginx `auth_request`; 204/401).
- Brain token registration (R-B1): `grid/src/api/routes/brain-token.ts` calls `admit` for non-citizens.
- Review Focus 2, 3, 4 tests here. Properties **P-IMM-03** sanctioned (Genesis freeze/exile) never admitted; **P-IMM-04** a pass is issued only after a passing standing (and C1 `ok` for foreigners); **P-IMM-05** no Civic-DID is ever created by `admit` (stateful test over random admit/join/sanction/expire/restart sequences).
- Commit.

### Task B3: Route classes + gate + rights

**Files:** Create `grid/src/api/route-class.ts` (`ROUTE_CLASS: Record<string,'outside'|'inside'>`), `grid/src/api/preHandlers/insideGate.ts`, `scripts/check-route-classes.mjs` (add to the CI invariants job); Modify `grid/src/api/server.ts` (global hook after tryDid), `privateGridGate.ts` (folded: private = citizens), the market write routes (accept `visitor`), and confirm land/build/furnish/vote/bills/office/civic-work routes require `civic_member`; Tests `grid/test/immigration/inside-gate.test.ts`, `route-class.test.ts`.
- Mode R-B3: report logs `[immigration] would refuse <method> <route>` and lets through; enforce returns 401 `{error:'immigration_required', border:'/api/v1/immigration/admit'}`.
- Exempt: system-agent DIDs, operator-scoped routes.
- Civic due: test that `CivicDueStore` charges no pass-only holder (**P-IMM-06**).
- Review Focus 5 test: an unclassed route fails `check-route-classes.mjs`; `lookupClass` of an unknown route returns `inside`.
- **P-IMM-07**: in enforce mode an inside route answers only for `visitor | civic_member | government` (or exempt); every outside route answers regardless of tier.
- Commit.

### Task B4: Info and search (open)

**Files:** Create `grid/src/api/routes/immigration-info.ts`; Test `grid/test/immigration/info.test.ts`.
- `GET /api/v1/immigration/info` → Grid profile, Polis, laws in force (titles), zones, land counts, Nous count, visibility. `GET /api/v1/immigration/search?q=` over those (q 1–80 chars; laws, zones, public Nous names). No balances, no private text. Outside-class.
- Commit.

### Task B5: Formal legs

**Files:** `verification/tla/Immigration.tla` + `.cfg`, `verification/lean/Verification/Immigration.lean`, `verification/PROPERTIES.md` (P-IMM-01…08).
- TLA+ actions: Arrive, Admit, Expire, Revoke, Join(Polis approves), Sanction(freeze/exile, own or other Grid), Restart, SwitchMode. Invariants P-IMM-03/04/05/07 + **P-IMM-08** no inside access without pass or citizenship in enforce mode. Bounds reported (≥3 DIDs, 2 Grids).
- Lean: the decision order of `admit` as a pure function; theorems for P-IMM-03/04/05/08. No sorry/admit/axiom.
- Each leg broken once on purpose.
- Commit.

## Area D — Crew (agent D, on the Mac Studio)

Follow `GENESIS-IMMIGRATION-CREW.md` exactly. Interface to E: published `grids/data/genesis.json` (exterior + Immigration Center, open) and `grids/data/genesis.inside.json` (other interiors), same `version`.

## Area E — Map, inside file gating, rollout (agent E; consumes B2/B4 routes and D's two files)

### Task E1: nginx gating of the inside file

**Files:** Modify `docker/nginx.guide.conf` / `docker/nginx.noesiis.conf.template`: `location = /grids/data/genesis.inside.json` → `auth_request` to `/api/v1/immigration/pass/check` (citizen cookie or pass). Test: config test in CI (`nginx -t` in the existing docker job) + a grid test that `pass/check` answers 401 without and 204 with a pass.
- Commit.

### Task E2: The map's first stop and border panel

**Files:** Modify `dashboard/src/components/worldmap/GridStationModel.tsx`, `grid-station-store.ts`, `crew-view.ts`, `orbital-bevy.ts`; Create `dashboard/src/components/worldmap/border-panel.tsx`, `border-store.ts`; Tests `dashboard/src/components/worldmap/__tests__/border.test.tsx`.
- Entering Genesis from the outside view eases the camera to the arrival dock and opens the border panel: info (B4), search (B4), "Show your DID" (Portal sign-in for a person → `admit` with `portal_session`), status text from `AdmitResult` (copy: "Welcome, visitor — your pass lasts until <time>", "Citizen — welcome home", refusal reasons in plain words, never a sanction reason). Only after `visitor` or `citizen` does the map load `genesis.inside.json` and open districts/rooms.
- Review Focus 1 test: pass expiry → back to the Center panel.
- No new `useEffect` (ratchet): `useSyncExternalStore` over `border-store`.
- i18n strings added to `map-i18n.ts` for the six map languages.
- Commit.

### Task E3: Docs, decision, rollout

**Files:** `wiki/1-design/decisions.md` (D-V3-48 row; mark D-V3-11..15 superseded for the inside; amend D-V3-33/41/43 lines), the relevant wiki page for the border flow, `.planning/STATE.md` one line, a report `docs/reports/noesis-genesis-immigration-2026-11-29.html` (self-contained) + index rebuild.
- Rollout on prod: deploy with `GRID_IMMIGRATION_MODE=report`; read the report log for 24 h of real traffic (or a fixed sample) and fix any wrongly classed route; then set `enforce`, redeploy, and verify: outside 200 without sign-in; inside 401 without a pass; pass opens it; Civic-DID opens it; `genesis.inside.json` 401 without, 200 with.
- Commit.

## Execution order and the five agents

| Agent | Area | Starts | Depends on (by interface) | Merge order |
|---|---|---|---|---|
| A | A1–A2 | now | — | 1 |
| C | C1 | now | `PassportKind` (A1 types: copy the type, reconcile at merge) | 2 |
| D | crew | now (Mac Studio) | — | independent |
| B | B1–B5 | now, mocks A/C | A1, C1 | 3 |
| E | E1–E3 | after B2 routes are on a branch | B2, B4, D | 4 |

At most two agents run test suites at the same time: A and C first, then B, then E. D runs on the other machine.
