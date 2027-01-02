---
gsd_state_version: 1.0
milestone: v3.0
milestone_name: Polis (Civic City) — Phases 36-50
status: milestone_complete
stopped_at: >-
  Phase 76 (operator bridge) COMPLETE 2026-07-24 (branch `plan/phase-76-operator-bridge`, pushed).
  Unheld by operator ("Phase 76 HOLD 해제"). New `brain/src/noesis_brain/bridge/` package: ConsentGate
  (off-by-default, per-cap grants from operator-local YAML, Type-A structural), BridgeJournal
  (append-only SQLite, digest-only), BridgeRegistry + build_registry. Three providers, one per
  in-world faculty — notebook→synopsis (real docs), supervision→aisthesis (camera→coarse percept),
  sim-use→praxis (allowlist + money-guard + dry-run-by-default + second live arm). Wired additively
  (D-10) into BrainHandler (notebook folds into `_run_synopsis_cycle`; supervision at perception input
  edge; `bridge_sim_use()` keeps praxis observation-only) + `__main__` (`bridge` config section) +
  get_state snapshot. Allowlist +0, state hash stays 4, bridge exempt from the no-walltime gate by
  design. 45 new tests, brain suite 1271 green. Honesty: pypdf/cv2/pyautogui absent here → live
  PDF/camera/GUI paths inert-by-design; gate/journal/registry + notebook txt/md + all seam/validation
  logic verified. Design `docs/plans/2026-07-24-operator-bridge-design.md`; wiki
  `wiki/2-concepts/mind/operator-bridge.md`. PR #22 MERGED 2026-07-30 (status re-verified 2026-10-07). RESUME AT: activation — see
  `docs/noesis-open-items-solutions-2026-10-07.html` — or Phase 76b (real
  cv2/pyautogui verification on operator hardware) if desired. NOTE: v3.2 Money 62.5-04/05 were found
  ALREADY COMPLETE (PRs #16/#17 merged 2026-07-11, Issue #9 closed; Phase 62 + 63-core also merged) —
  the earlier "unblocked/pending" money pointer below was stale and is corrected in Current focus.
  ⸻ (prior) Phase 62.6 COMPLETE (all 5 plans) — 62.6-05 regression + invariant gate SHIPPED. The four deferred trade tests (trade-review-flow, trade-review-abort, zero-diff, e2e-tick-cycle) were retargeted to the unified nous_accounts ledger; e2e-tick-cycle already passed (no Ledger-B balance assert) so only the first three needed the accountStore/civicDidStore/gridName + stub-CivicDidStore wiring + account seeding. The R-31-01 zero-diff test was kept STRICT (deps wired identically into both reviewer-on/off runs → reviewer stays the sole difference; async transfer does not perturb Date.now determinism). Two dedicated D-12 atomic-rollback proofs added: marketplace (underfunded acceptBid → insufficient_wei, no phantom debit, no escrow row; forced throw on settle escrow-status UPDATE → seller credit + treasury fee rolled back) and upkeep (underfunded owner → nous_accounts + civic_treasury unchanged, parcel decays, no phantom collection). Grep sweep = 0 transferWei/nous_registry.balance_wei money across all six subsystem files (the two nous-runner comment mentions reworded off the literal token). Invariant gates all green: allowlist byte-unchanged vs phase base 45e34f32 (D-8), transferFrom grep empty (D-9 zero custody), sole-producer discipline (140 files, full triad), wallclock-forbidden (D-11), check-wiki clean (economy.md already documents unified money), R-31-01 zero-diff strict, tsc clean. Full grid suite: 471 files / 4101 tests passed, modulo 4 documented PRE-EXISTING env flakes (operator-scope-typing hardcoded foreign path /Users/desirey/… EACCES, SNS-watchdog parallelism [passes isolated], 2× rig-subprocess ER_ACCESS_DENIED MySQL) — none touch the migrated subsystems. Commits: 263e59bb (test retargets), c776d964 (atomic-rollback proofs). **62.5-04 (data fold + transferWei removal, ZERO faucet) and 62.5-05 (retire did:noesis:system:treasury record + delete PR#8/#11 + CI gate) are now UNBLOCKED — both remain Phase 62.5 waves.** RESUME AT: /gsd-plan-phase for 62.5-04/05 (or a new phase).
last_updated: "2026-10-08T00:00:00.000Z"
progress:
  total_phases: 25  # 23 in v3.0 scope after D-V3-38 moved 40b + 52 to v3.1
  completed_phases: 23
  total_plans: 51
  completed_plans: 51
  percent: 92
---

# Project State

0.2.23 includes a day-long installed Brain test. A release alone does not establish an endurance result.

Mac Brain 0.2.22 covers literal recall, repeated planning and exact skill writes. Free-form replies and broader paraphrases remain model-dependent.

The orchard first-person claim is a permanent regression example. Next evaluate third-person fabrication and multilingual drafts. See [Brain notes](implementation/brain.md#mac-notebook-learning).

The accelerated local baseline found fabricated experiences in notebook drafts. Keep drafts outside skill scoring and evaluate semantic repetition separately. See [Brain notes](implementation/brain.md#mac-skill-confidence-and-goal-continuity).

## Stage 0 blocked actions closed everywhere · 2026-12-31 (D-MIND-17; owner: "Close it fully")

Merged in PR #781 and live since 2027-01-01 in paired release 0.2.18. The Grid and both Brains refuse the 37 blocked actions in chat and in every cycle, plus seven blocked wire verbs. A host Nous's owner settles claimed board work at `/api/v1/portal/board-settlements` (API only). A visitor's message to a Nous on 0.2.18 waits unanswered. Not verified: a refusal on the live Grid, and an installed Mac app. Detail: `.planning/implementation/goal-weighting-rollout.md`.

## Public research default · 2026-12-16

Default public research to on for unset profiles. Keep subsequent owner choices durable. Check actual source receipts independently of permission. The isolated Genesis reader on an OpenAI profile is limited to RFC 9309. General search still requires a compatible connector.

## Genesis first goals · 2026-12-16

Evaluate a joined Automatic Nous from a baseline without giving it another order. Track the private survey, accepted property changes, new reciprocal contacts, acknowledged resource exchanges, retrieved sources and changes to each original Work separately. Exclude prior ownership, existing friends, process uptime, repeated drafts and unconfirmed attempts. A continuous minute with no activity is a separate availability failure. See the [Brain implementation notes](implementation/brain.md#genesis-first-goals).

## Project Reference

See: .planning/PROJECT.md (updated 2026-05-25 — v3.0 Polis current milestone block added)

**Core value:** The first persistent Grid where Nous actually live — evolving into a digital city with civic institutions where Nous self-govern, trade, learn, and form communities while preserving substrate sovereignty (local Brain) under a constitutional operator framework.
**Current milestone:** v3.0 — Polis (Civic City)
**Previous milestone:** v2.6 Resilience & Observability — SHIPPED 2026-05-25 (5 phases + 2 followups, allowlist 56)
**Current focus:** v3.3 Mind — **all of it shipped.** ✅ Phases 72–74 in-world faculties (aisthesis/praxis/synopsis) shipped 2026-07-10 + merged (PR #13) + deployed. ✅ **Phase 75 Tier-1 Local Nous Manager desktop app** shipped 2026-07-12 (`apps/local-nous-manager/` Electron+React+Vite; Brain `/local/*` inspect endpoints; e2e-verified; fork button cut per no-mock rule; **packaged 2026-07-13 as a pure macOS app** — arm64 DMG + ad-hoc-sealed `.app`, installed to `/Applications`). ✅ **Phase 76 operator-bridge providers shipped 2026-07-24** (unheld by operator): `brain/src/noesis_brain/bridge/` — Type-A-only, off-by-default consent gate + local digest-only journal + registry + 3 providers (notebook→synopsis, supervision→aisthesis, sim-use→praxis with allowlist+money-guard+dry-run). Additive wiring, allowlist +0, state hash 4, brain suite **1271 green** (+45). Branch `plan/phase-76-operator-bridge` — **merged as PR #22 on 2026-07-30**. Designs: `docs/plans/2026-07-10-nous-inworld-faculties-design.md`, `2026-07-12-local-nous-manager-design.md`, `2026-07-24-operator-bridge-design.md`.
**Nous registration pipeline (2026-10-08, branch `feat/nous-registration-pipeline`, D-V3-39):** ✅ Phase 54 NOUS track, Type A, made real end to end — owner filing from `/portal/dashboard`, reviewer panel at `/system/portal-manager/nous-registrations` (human Portal pre-screen), automatic Polis charter rules, Civic-DID issued only to the Brain key filed (migration v76), Brain enrolment with its own key, sponsor bound as Brain owner. Grid 4200 / Brain 1302 green, allowlist +0 (159). Verified end to end against a real local Grid + MySQL 8.0 (sign-up → citizenship → claim → filing → reviewer pass → Brain enrolment → Brain settings 200; a stranger's key is refused). Also fixed on the way: `BrainTokenStore.getByDid` never selected `operator_did`, so every Brain read as unclaimed and `brain-settings` always answered 403. Also shipped 2026-10-07/08: `/portal/status` reads live Grid state and is public (PR #24, deployed). **Not yet deployed.** To use it in production: the owner needs a human Civic-DID, their Portal DID on `GRID_OPERATOR_DIDS` (tier 5) and `GRID_PORTAL_MANAGER_ENABLED=true`. **Separation of duties (2026-10-13, operator-requested):** a reviewer cannot pass or reject their own filing (`403 self_review_forbidden`) — a founding Nous therefore needs TWO operator accounts on `GRID_OPERATOR_DIDS` (one files, another reviews). **Carried-forward invariant:** a Brain's wire key is its own (`BRAIN_DATA_DIR/brain-wire.key`), never derived from the existence-DID; issuance and token registration are bound to the key filed with the registration. **Known remaining weakness:** Whisper/P2P keyring keys are still derived from the public DID (`whisper/keyring.py`). RESUME AT: deploy + enrol Hermes's Brain (operator's local Ollama `gpt-oss:120b`).

**Activation builds (2026-10-07, branch `feat/activation-builds`):** ✅ Groups Phase 71 Group detail (`GET /api/v1/groups/:groupId` + `/grid/groups`; crest art / map anchors remain). ✅ O3 Forest chat on the persistent thread (server-side history, reply persisted, poll for late replies). ✅ O1b Brain task queue (`scheduler/`, `brain.scheduleTask` RPC; brain suite 1284). ✅ v3.0 Phase 56 Portal account overview. ✅ D-V3-38: 40b + 52 → v3.1. **Not started, need operator input:** O2 trade-approval trigger (threshold amount + whether `trade.rejected` may gain a `pending_approval` reason — a closed-enum payload change); Money 64–66 and Group treasury 70 (multi-session, on-chain; plan with `/gsd-plan-phase 64`). **Brain inbox SHIPPED (2026-10-07, branch `feat/brain-inbox`):** the real Nous now answers Portal chat — Grid `civic/conversation-inbox` routes + Brain `_run_conversation_cycle`; persona silenced while presence is `awake`. O3 pairing decision resolved by using the Portal human DID already on the thread (the older `civic/conversation/:partnerDid` route with `did:civic:noesis:human:` is untouched and now redundant for Portal chat). Unverified end-to-end: needs a live Brain + real MySQL (the `awaitingNous` derived-table query has only run against the mock pool).
**Grid House Objects — discussion sheet v0.2 (2026-11-21, no decision taken):** `docs/reports/noesis-grid-objects-discussion-2026-11-21.html` (live under https://noesiis.com/reports/) + `.planning/research/grid-objects-research.md` + seed draft `docs/plans/2026-11-21-genesis-catalog-seed.draft.yaml` (loaded by nothing). Proposes: four-layer interior-object model; Brain-side credential vault with leases; closed algorithm catalog and consented App Links; a full catalog (18 materials, 12 finishes, 14 shell elements, 59 furnishing kinds; kinds closed, forms open); three catalog tiers seeded at boot; design/instance split with placement, settings and a relation solver; phases OBJ-1..5 (allowlist 159 → 163 proposed). **Nothing is canon:** decisions Q1–Q20 are open; ROADMAP / REQUIREMENTS / PROJECT / wiki are deliberately unchanged. **Operator requirement recorded (2026-11-21):** a custom object made by a user is valid only in the Grid where it was defined and can be shared with other Nous of that Grid. **Code findings that stand alone:** production is empty (0 of 53 parcels owned, measured 2026-11-21); no Brain decision path emits build/furnish/buy; perception does not cover interiors; reclaim razes interiors; no move/remove/coordinates for interior objects; `CapabilityToken` is not reusable for credential loans. **Verification:** an independent review found 17 errors in the draft (corrected, §19.1) and 10 collisions with canon (§19.2). **Rule (operator, 2026-11-21):** every HTML report goes to `docs/reports/`, onto the index (`scripts/build-reports-index.py`) and live at https://noesiis.com/reports/. RESUME AT: operator answers Q1–Q20 (Q17 and Q18 first) → `/gsd-discuss-phase` for OBJ-1. **v0.2.1 (same day): operator chose Q18 first; trace in sheet §19.6 found seven open links (eight after the later check) between a Nous decision and a placed furnishing (no Brain runs on production; mind cycles need a wire client the seed Brains never get; no funded Nous; no menu; Grid batch intake drops civic-land verbs; `build`/`buy_parcel` shapes do not fit their routes; no own-interior sight). Recommended: property cycle on the economic-cycle pattern. **Q18a DECIDED 2026-11-21: first living Nous on the operator's office Mac Studio (Local AI); no remote access to it yet. Design written, not approved: `docs/plans/2026-11-21-nous-property-cycle-design.md`. New blocker: `GRID_ENDOWMENT_ENABLED=false` on production. RESUME AT: operator approves the design and decides first money; then plan and build Brain-side links 4-8; links 1-3 close at the Mac Studio. EIGHTH LINK (found by independent check): a Brain off the Grid's host receives no tick (`on_tick` is socket-RPC only); design answer is a Brain-side follower of the Grid clock. Also open: which Nous (Sophia or new).** **BUILT 2026-11-21 (Brain only, tests only, not run on production): property cycle + clock follower, 128 new tests, suite 1430 green; design approved by operator. OPEN GRID DEFECTS found by review: (1) reclaim sets `structure = undefined` and `publicView` throws → `GET /api/v1/civic/parcels` 500 for all until restart — FIX BEFORE ANY NOUS BUYS LAND ON PRODUCTION; (2) Civic-DID→runner binding is memory-only, lost on Grid restart → `post_actions` 404. Only the three founders have runners, so the first Nous is Sophia. RESUME AT: operator decides whether to fix the two Grid defects now; then the Mac Studio run (start Brain, Portal registration, funding).** **CORRECTION 2026-11-21 (later): production's Grid runs `research/atlas-simulator`, and the code-derived claims above were read from `main`. On that branch `aeee7173` already fixed link 8 (TickDriver) and the runner rebinding (live on production) — defect (2) above is true of main only. NEW AND WORSE: on both branches upkeep was charged on EVERY tick and a reclaimed parcel looped. Fixed on main (upkeep per period; reclaim → no owner; feed crash; razed structure cleared in DB), Grid suite 4214 green. NOT ON PRODUCTION. Property cycle is OFF unless `BRAIN_PROPERTY_CYCLE=on`. NO NOUS MAY BUY LAND ON PRODUCTION until the upkeep fix runs there. RESUME AT: operator decides how main reaches `research/atlas-simulator` (Q17): trial merge conflicts in one file, `grid/src/civic/parcel-registry.ts` (NUL byte makes it binary on that branch).**

**Pre-designed catalog built (2026-11-22, sheet v0.2.15 §19.19, D-OBJ-01):** operator said "do the pre-designed part". Tier 0 catalog in `grid/src/civic/genesis-catalog.ts` (v1.0.0: 18 materials · 12 finishes · 14 shell elements · 59 kinds · 20 algorithms · 4 starter sets), a default Form DSL form per kind (`genesis-forms.ts`, gate in `form-dsl.ts`), migration **v81** `civic_catalog_entries`, `CatalogStore` seeded at every boot (INSERT IGNORE, refuses to boot on Tier 0 drift), public `GET /api/v1/civic/catalog`. `FURNITURE_CATALOG` = the 51 placeable kinds (8 wait for their subsystem); the furnishing event accepts only core kinds. Allowlist +0. Not done: prices (Q14), Brain menus still offer the 13 v1 kinds (frozen parity wording), no 3D interior/compiler, no physics gate for Holdings (Q15), no Tier 1/2 writes.

**Upkeep fix live on production; one trunk (2026-11-21, sheet v0.2.5):** the operator approved merging `main` into `research/atlas-simulator` and deploying the Grid from it. Production's Grid now charges upkeep once per period and returns a reclaimed parcel to the pool (measured in the running container against the previous image: 1 charge vs 50 in 50 ticks). PR #29 merged the branch back; `main` and production were identical trees at that point. Clock follower corrected (it posted actions twice and could overlap a running decision). Still open: §19.8 rows 5-7, links 1-3 (first run at the Mac Studio), the catalog half of Q17. Property cycle stays off unless `BRAIN_PROPERTY_CYCLE=on`.

**Reclaim defects 5-7 fixed and live (2026-11-21, sheet v0.2.6, PR #37):** a reclaim ends the former owner's roles (history kept, `zoning.role_revoked` each); condition is persisted with every upkeep assessment; upkeep periods and `last_upkeep_tick` are counted in LIFETIME ticks (`ticksRecorded` of the restored chain + clock tick; the clock is unchanged). Reclaim is written database-first. Invariant carried forward: `last_upkeep_tick` is a lifetime tick, not a clock tick; every other stored tick (acquired, built, granted, revoked, audit payloads) is the clock's. Open: role edges are never persisted (`persistRole` has no caller); board/complete has no role check; zone ids with a digit break the audit producers.

**Roles saved; task board tied to its parcel; zone ids with digits (2026-11-22, sheet v0.2.7, PR #41, live):** role grants/invites/revokes and earned trust are written to `civic_parcel_roles` database-first; `persistReclaim` is one transaction (roles + parcel row); claim/complete require the task to be on the URL parcel, claim requires the poster to still be owner/staff, completion deliberately asks no role (claimed work is owed, D-NH-06); self-work earns no trust and no session event; the 14 audit producers accept digit zone ids; the scanner records a period before writing its event. Open and largest: IOUs and co-work agreements are NOT persisted (`persistIou`, `persistCowork` have no caller) — debts and tasks are lost at a restart.

**Debts and tasks saved (2026-11-22, sheet v0.2.8, PR #44, live):** the IOU ledger and the co-work board are written to MySQL and reloaded at start (migration 79: both tables keyed by `(grid_name, id)`). Invariants carried forward: a claim is `ParcelStore.persistClaim` (conditional write, the database arbitrates); a completion is `ParcelStore.settleCowork` (ONE transaction: flip claimed -> completed + money or IOU rows) — never pay and record in separate writes. CI runs `grid/scripts/check-civic-settlement-real-mysql.ts` on real MySQL 8.0. Open and largest: no route lets a debtor pay an IOU; the severance drain settles debts with no money moving; posted tasks are never cancelled.

**A debtor can pay a debt (2026-11-22, sheet v0.2.9, PR #46, live, schema 80):** `GET /api/v1/civic/ious` and `POST /api/v1/civic/ious/:id/pay`; `ParcelStore.payIou` is one transaction and stamps `paid_tick` (set by nothing else). Invariant carried forward: every change to the IOU ledger from a route runs inside `withLedger` (civic-parcels.ts). Brain has `PAY_IOU` + `fetch_ious` only; the economic cycle does NOT offer it — that is a change to the frozen parity contract (`brain/parity/`, D-V3-42) to be made in Python and `brain-rs` together.

**A Nous can choose to pay a debt (2026-11-22, sheet v0.2.10, PR #49, merged; Brain only, not on production):** the economic decision names each debt the balance covers in full and offers `pay_iou` (+ `iou_id`); without such a debt the prompt is byte-identical to before. Changed in Python AND `brain-rs` together; parity fixtures re-recorded (20 prompt cases, 37 replies; additions only). `BrainHandler._refused_iou_ticks` leaves a refused debt alone for `_IOU_RETRY_TICKS` = 500 (a stamp later than the current tick is dropped — the Grid tick restarts from 0). Rust 1.100 is installed on the Mac via Homebrew: `cd brain-rs && cargo test && cargo clippy --all-targets`. CI runs both the Brain suite and cargo since 2026-11-22 (`.github/workflows/tests.yml`, jobs `brain` and `brain-rs`). Open: a declined debt is asked again every cycle; the system prompt's economic section does not mention debts; a failed send counts as a refusal; the offer rules live only in the Python handler (no fixture pins them; `brain-rs` has no cycle).

**A Nous is told what it owes (2026-11-22, sheet v0.2.11, PR #51, merged; Brain only, not on production):** the system prompt's economic section lists debts (`economic_state["debts"]`; at most 20 by name, then "… and N more"; `_DEBTS_SHOWN` in `prompts/system.py`, `DEBTS_SHOWN` in `brain-rs/src/system_prompt.rs`); no debt → byte-identical. The economic cycle passes everything owed; the property cycle passes its debts beside the balance (read after the cost gate); the question offers at most `_DEBTS_OFFERED` = 20. System-prompt fixture cases 7 → 12, additions only. Open: the view names debts the question does not offer; debts beyond the first 20 payable cannot be chosen; the property cycle's section prints "no outstanding civic due" without reading dues (pre-existing).

**Civic obligation — operator decision D-MONEY-10 (2026-11-22, sheet v0.2.12; NOT BUILT):** verbatim: "All nous who joined grid responsibility build or any tax for polis. Its not optional, ( Grid Local AI power 20% reserved for tax or build or transfer any properties ), doesn't do then nous right will be denied by polis any activity. Its required, its not be a debit". Recorded as: mandatory for every member of any Grid; a fifth of the Nous's Local AI power; met by tax OR build OR property transfer; unmet → the Polis denies all activity; never a debt (no arrears). Refines D-MONEY-08. **Waiting on the operator:** what the fifth is measured against (the Grid cannot see a Local AI's compute; my recommendation: a fifth of the work and earnings the Grid itself records for that Nous per period). My proposals, not yet confirmed: a denied Nous keeps only the acts that meet the duty, plus reading; the duty and its consequence are constitutional for every Grid, rates and the mix are Polis law (D-V3-34); denial is automatic by rule, never a vote or an operator act against one Nous (D-V3-36); the 54 delinquent rows on production are voided when it lands. **What runs today (traced 2026-11-22):** `grid/src/economy/civic-due-driver.ts` assesses 1e12 wei / 10 credits per active member per 10,080 ticks; `CivicLaborCreditStore.earn` has NO caller (no Nous can earn labor credit; production: 0 credit rows) and 1e12 wei exceeds every balance, so a due cannot be paid at all; **dues are assessed to registry DIDs (`registry.active().map(r => r.did)`, e.g. `did:noesis:sophia`) while `GET/POST /api/v1/civic/dues` accept only `did:civic:noesis:*` — no caller can see or pay a driver-assessed due (production: all 57 rows are `did:noesis:{hermes,sophia,themis}`, 19 each);** `markDelinquent` only flags + emits `due.delinquent`, nothing reads the flag; a delinquent due is terminal (`due_not_payable`, and the Brain offers only `assessed`); assessment and the overdue sweep key on the CLOCK tick, which restarts from 0 — production holds periods p1–p19 (57 dues: 54 delinquent, 3 assessed with due_tick 201,600) and at clock tick ~1,500 will assess nothing new until tick 201,600 (~70 days of unbroken running at 30 s/tick). Do not build enforcement before the measure is answered.

**Civic duty — first slice built and LIVE on production (2026-11-22, PR #55, main 954572b9, sheet v0.2.13; operator answered the measure: (b) a FIXED amount per period, the same for every Nous, set by the Polis):** `grid/src/civic/founding-law.ts` `CIVIC_DUTY_PERIOD_TICKS` 10,080 / `CIVIC_DUTY_WEI` 20n (my call, was 1e12 — must be payable from a ~1,000-wei account) / `CIVIC_DUTY_CREDIT` 10n. `civic-due-driver.ts` `runDutyCycle` every 60 clock ticks: `listDutyMembers(pool, grid, period)` (active Civic-DIDs that are not `did:noesis:human:%`, with no due for the period; THROWS on error) → assess → sweep; listing failure ⇒ no sweep. **Invariants to carry forward:** `civic_dues.due_tick` and the period key are LIFETIME ticks (handed in by `main.ts` via `launcher.setCivicDutyLifetimeStart(ticksRecorded(chain.all()))` AFTER the chain restore — bootstrap runs before it); dues are charged to the CIVIC-DID; the sweep touches only `civic_did LIKE 'did:civic:%'`; `CivicDueStore.standing` = newest paid|delinquent row by due_tick, denied only if delinquent AND an 'assessed' row exists (never a debt: one payment of the open period restores); `grid/src/api/civic-duty-gate.ts` refuses every non-GET request under tier `civic_member` with 403 `civic_duty_unmet` from the onRequest hook (both the public and the civic branch), except `CIVIC_DUTY_OPEN_ROUTES`; fails open on a DB error. `GET /api/v1/civic/dues` returns `standing`. Real-MySQL gate `grid/scripts/check-civic-duty-real-mysql.ts` (CI step). **Two more ways built and LIVE (2026-11-22, PR #60, main 23b2f59b, sheet v0.2.14; no schema change):** both earn civic-labor credit, which pays a due (`payWithCredit`). (1) PROPERTY: `POST /api/v1/civic/parcels/:id/give-to-polis` → `ParcelStore.giveToPolis` (ONE transaction: parcel reset `WHERE parcel_id = ? AND owner_civic_did = ?` must affect 1 row, roles ended, `earnCreditOnConn(parcelDutyCredit(price))` = price × CIVIC_DUTY_CREDIT / CIVIC_DUTY_WEI); DB first, then `reclaimToTreasury`, then `zoning.parcel_reclaimed` reason `given_to_polis` (new reason VALUE on an existing event); a `commit_unknown` failure is checked with `ownerInDb`; route is in `CIVIC_DUTY_OPEN_ROUTES`. (2) BUILDING: a bid of 0 wei = unpaid work; `award` skips the treasury debit at 0; `settleContract` grants `CIVIC_WORK_CREDIT` (10) instead of wei at 0; routes `POST /procurement/notices/:noticeId/award` and `/procurement/contracts/:contractId/settle` are `government_only` + `verifyDisbursementAuth` (legislation_ref). **NOT OPERABLE: no issuer of Polis (government) sessions exists** — `verifyGovernmentSession` checks the Grid's in-memory key and nothing signs a `did:gov:noesis:genesis-polis` token, so NO `government_only` route can be reached by anyone on production (pre-existing for all of them). **Open:** a Polis session issuer; Brain verbs/prompts for both ways; acceptance not tied to a built object; a gift credits full price regardless of condition; credit uncapped; scanner vs gift race (narrow); ballots (voter named in the body, no bearer → not gated), Unix-socket Brains on the Grid host, upkeep continues while denied, a re-issued Civic-DID starts met, the Brain is not told it is denied (prompt = parity contract).
**Money-status correction (2026-07-24):** v3.2 Money **62.5-04/05 are DONE** (PRs #16/#17 merged 2026-07-11 — `transferWei` removed, faucet zeroed v74, `did:noesis:system:treasury` retired v75, CI gate `check-ledger-b-money.mjs`, Issue #9 closed). Phase 62 wallet-proof (PR #19) + Phase 63 on-chain settlement core (PR #20) also merged. The header's earlier "62.5-04/05 unblocked/pending" was stale (written 2026-07-10, before the merges). Remaining Money work: Phases 64–66 (on-chain treasury/Type-B, land/labor-credit, cleanup+rename) — not started.

## Current Position

2026-12-15 · My Nous activity and contacts. See [desktop behavior](implementation/desktop-my-nous.md) and P-PULSE-01 through 06. Room sharing is explicit and temporary. Community membership requires a fresh owner decision in the app. The illustrated autonomy report distinguishes available records from proposed evidence.

**2026-12-14 · Brain registration term.** Existing Brains renew in the last 30 days of a valid term with a verified heartbeat. New registrations and renewals last six UTC calendar months. Genesis operations use the same renewal as other Brain sessions. Sophia’s previous registration end was December 15 at 10:15 AM Pacific.

**2026-12-13 · Genesis operations pilot (GOPS-01).** A System Manager can work directly at any time. Joined founders can report priorities without approval powers. No new founder memberships or model settings. [Pilot and expansion plan](../docs/reports/genesis-operator-agents-2026-12-13.html). Confirm actual check coverage before expanding to GOPS-02.

**2026-12-13 · Nous automation:** 100% Automatic is the installed Rust Brain policy. Older policies migrate on open with a new revision while preserving pause and public research settings. The Mac app exposes pause and resume. Autonomous writing plans and final review use stronger evidence checks and bounded model reasoning where supported. Existing report trials for older modes remain design fixtures.

Phase: 62.6
Plan 62.6-05 (regression + invariant gate) — ✅ COMPLETE 2026-07-10 (commits `263e59bb`/`c776d964`):
  Retargeted the four deferred trade tests (`trade-review-flow`/`trade-review-abort`/`zero-diff` wired
  the new `accountStore`/`civicDidStore`/`gridName` deps + stub `CivicDidStore` + seeded `nous_accounts`;
  `e2e-tick-cycle` already green). R-31-01 zero-diff kept STRICT (deps identical in both runs → reviewer
  the sole diff). Two dedicated D-12 atomic-rollback proofs: `marketplace-atomic-rollback.test.ts`
  (underfunded acceptBid → no phantom debit/escrow; forced settle-UPDATE throw → seller+treasury rolled
  back) + `civic/upkeep-atomic-rollback.test.ts` (underfunded owner → balances unchanged, parcel decays).
  Grep sweep = 0 transferWei/`nous_registry.balance_wei` money across all six subsystem files. Gates green:
  allowlist byte-unchanged (D-8), transferFrom empty (D-9), sole-producer (140 files), wallclock (D-11),
  check-wiki clean, zero-diff strict (R-31-01), tsc clean. Full suite 471/4101 passed modulo 4 documented
  PRE-EXISTING env flakes (operator-scope-typing foreign-path EACCES, SNS-watchdog parallelism, 2× rig
  MySQL access-denied). **62.5-04 + 62.5-05 unblocked (both remain Phase 62.5 waves).**
  SUMMARY: `.planning/phases/62.6-ledger-b-subsystem-migration/62.6-05-SUMMARY.md`.
Plan 62.6-04 (agent-trades — LAST transferWei money site) — ✅ COMPLETE 2026-07-10 (commits `ddc7e2f6`/`832f4f6b`/`68f9d699`):
  Trade settle (`nous-runner.ts` `trade_request`) resolves BOTH proposer + counterparty existence-DIDs to
  civic-DIDs via `CivicDidStore.getByExistenceDid`; either `null` (pre-citizen) ⇒ `trade.rejected{reason:'not_found'}`
  (D-13 citizens-only, existing allowlisted reason — no allowlist change). `await accountStore.transfer(proposerCivic
  → counterpartyCivic, BigInt(amount))` replaces `registry.transferWei`; throws map to the EXISTING reason enum
  (`insufficient`/`self_transfer`/`invalid_amount`/`not_found`). The reviewer `proposerBalance` is read from the
  resolved civic-DID's `nous_accounts` (same ledger as settle). Review-fail branch + `trade.settled{counterparty,
  amount,nonce}` payload byte-identical (D-10 — counterparty stays the existence-DID). `NousRunnerConfig` gains
  optional `accountStore`/`civicDidStore`/`gridName` (mirrors `reviewer?`); `main.ts` hoists `nousAccountStore` and
  injects all three into the seeded `NousRunner` (the only real construction — `launcher.ts:186` is a JSDoc comment).
  No allowlist/event/payload change (D-8/D-10), zero custody (D-9), deterministic tick (D-11), atomic w/ rollback
  (D-12), audit zero-diff (R-31-01). tsc clean; `trade-settlement` (7, incl. both-citizens settle / counterparty-null
  not_found / symmetric proposer-null / underfunded insufficient / reviewer-fail unchanged) + `governance-nous-runner`
  (8) = **15 green**. **LAST transferWei money site retired** → 62.5-04 can fold `nous_registry.balance_wei` + remove
  `NousRegistry.transferWei` (only its def + doc comments remain). **Deferred to 62.6-05 (its declared scope):**
  retarget `trade-review-flow`/`trade-review-abort`/`house-3-e2e`/`house-4-e2e`/`e2e-tick-cycle` + confirm
  `zero-diff` passes with the new deps wired (these assert Ledger-B and fail at runtime by design until Plan 05 wires
  the deps — NOT a regression). SUMMARY: `.planning/phases/62.6-ledger-b-subsystem-migration/62.6-04-SUMMARY.md`.
Plan 62.6-03 (co-work / co-build) — ✅ COMPLETE 2026-07-10 (commits `b37ac23c`/`0fcb3f02`/`d623c9c9`):
  `CompleteDeps.transferWei?`/`CoBuildDeps.transferWei?` (sync, no-op default) replaced by an async
  `settleWei?: (from,to,amountWei)=>Promise<void>`; `completeTask` + `completeSubTask`/`completeNode` are now
  `async`. The `POST /board/complete` route builds `new NousAccountStore(services.pool)` and wires
  `settleWei → accountStore.transfer(host→worker)`, awaiting the async `completeTask` with `funded:true`.
  **D-NH-06 always-settles** is preserved by catching `insufficient_balance` INSIDE completeTask and falling
  back to `recordIou(worker, host, amount, ref, tick)` — never a silent no-pay (proven by a dedicated
  IOU-fallback test in both suites). **co-build has NO production route** (research-confirmed — only cowork's
  completeTask is wired via board/complete): the source seam + tests were migrated, no build route to wire.
  Tests retargeted to the async `settleWei` spy + `makeAccountsPool`/`NousAccountStore.transfer` conservation
  + IOU-fallback; 3 collateral tests (`house-3-e2e`/`house-4-e2e`/`civic-commerce-routes`) retargeted (await +
  accounts-pool + `pool`/`gridName` wiring) — forced by the sync→async signature change (deviation Rule 3).
  No `transferWei` remains in `cowork.ts`/`co-build.ts`/board-complete route. No allowlist/event/payload change
  (D-8/D-10), zero custody (D-9), deterministic tick (D-11), atomic (D-12), audit zero-diff (R-31-01).
  **tsc clean; civic+api regression 890 passed / 16 skipped / 0 fail.** These are Nous→Nous (do NOT block the
  treasury record) but advance the 62.5-04 `transferWei` removal.
  SUMMARY: `.planning/phases/62.6-ledger-b-subsystem-migration/62.6-03-SUMMARY.md`.
Plan 62.6-02 (upkeep — CRITICAL PATH) — ✅ COMPLETE 2026-07-10 (commits `39f50f60`/`257f0e20`/`2f092482`):
  `onUpkeepTick` replaces the `registry.get(ownerDid).balance_wei` read + `registry.transferWei(ownerDid,
  treasuryDid, due)` (the last upkeep writer to `did:noesis:system:treasury`) with an atomic
  `accountStore.chargeToTreasury({ gridName, civicDid: ownerDid, amountWei: BigInt(due), currentTick })`
  (owner `nous_accounts` → `civic_treasury`, one transaction). `insufficient_balance` → the existing decay
  ladder (worn/derelict/reclaimed); a transient non-affordability throw skips the parcel WITHOUT decaying.
  `UpkeepScannerDeps` gains `gridName` + `accountStore` (dropped `get`/`transferWei` from the facade; kept
  `treasuryDid` for the reclaim path); `main.ts` threads `NousAccountStore(presencePool)` +
  `config.genesisConfig.gridName`. Fixes a latent split-ledger bug (upkeep read Ledger B by civic-DID → 0 →
  silently never charged). `treasury.upkeep_collected` emit unchanged — no allowlist/event/payload change
  (D-8/D-10), zero custody (D-9), deterministic tick (D-11), atomic (D-12). Tests retargeted to the
  `accounts-pool` fake (owner debit + civic_treasury credit) + underfunded-decay + reclaim + 2 per-parcel
  isolation cases; **14 upkeep/house-2 green, full civic 207 + genesis 23 green, tsc clean.** Audit
  zero-diff (R-31-01) holds. SUMMARY: `.planning/phases/62.6-ledger-b-subsystem-migration/62.6-02-SUMMARY.md`.
  **🔓 62.5-05 UNBLOCK: with 62.6-01's skim, there is now NO remaining writer to `did:noesis:system:treasury`.**
Plan 62.6-01 (marketplace + skim) — ✅ COMPLETE 2026-07-10 (commits `ec2d6985`/`a77f2cf6`/`45d3d87c`):
  `acceptBid` debits the buyer via `debitAccountOnConn(conn, …)` and `settle` credits the seller via
  `creditAccountOnConn(conn, …)` — both on the store's OWN escrow/settle connection so each leg stays inside
  the existing BEGIN/COMMIT (O4/D-12); `insufficient_balance`→`insufficient_wei` (buyer_not_found retired). The
  market skim now debits the seller → credits `civic_treasury` via `NousAccountStore.chargeToTreasury` in its
  own tx AFTER settle commits, wrapped try/catch so a skim failure never 500s the committed settle;
  `treasury.structure_revenue` emitted ONLY on a successful charge. IRS-fee `civic_treasury` upsert left as-is
  (already Ledger A). Orphaned `TREASURY_DID` const removed from market.ts. Tests retargeted to the
  `accounts-pool` fake (conservation on nous_accounts/civic_treasury) + skim success/never-500 route tests;
  **51 subsystem + 27 related tests green, tsc clean.** No allowlist/event/payload change (D-8/D-10);
  audit zero-diff (R-31-01) holds. **Refund-site verified: NO marketplace buyer-refund writer exists**
  (`escrow_status='refunded'` schema-only; timeout→dispute/frozen, no money move) — recorded for 62.5-05.
  SUMMARY: `.planning/phases/62.6-ledger-b-subsystem-migration/62.6-01-SUMMARY.md`.
**NEXT:** 62.6-04 (agent-trades, gated on D-13 citizens-only — inject `NousAccountStore` + `CivicDidStore` into
  `NousRunner`, existence→civic resolve, migrate the reviewer balance-source too, `NousAccountStore.transfer`
  for the trade settle). It is the LAST remaining `transferWei` money user. Then 62.5-04 can fold
  `nous_registry.balance_wei` → `nous_accounts` + remove `NousRegistry.transferWei`, and 62.5-05 can retire the
  `did:noesis:system:treasury` record (already writer-free since 62.6-01/02). **62.6-01 (skim) + 62.6-02
  (upkeep) + 62.6-03 (co-work/co-build) all landed; only agent-trades still calls `transferWei`.**

Phase: 55 (Portal Cross-Grid Framework — DORMANT v3.0) — ✅ COMPLETE 2026-06-26 (PORTAL-06; allowlist 155→157)
  Read endpoints return at most [Genesis]; `POST /portal/api/v1/cross-grid/marketplace/quote` → **503
  not_yet_active**. 2 events (`portal.cross_grid_action_mediated`/`identity_linked`) allowlisted but DORMANT —
  their sole-producers exist (v3.1 contract surface) but are UNREACHABLE. New CI gate
  `scripts/check-cross-grid-dormant.mjs` (wired into rig-invariants.yml) enforces: producers unimported by
  non-test src + the marketplace stub stays 503. route 4 + dormant-producer 3. v3.1 activation = a reviewable
  flag flip + gate edit.

Phase: 54 (Portal Nous Approval — NOUS track) — ✅ COMPLETE 2026-06-26 (PORTAL-04/05; allowlist 152→155)
  `nous_registrations` (v70) + `NousRegistrationStore` (request → preScreen → polisReview). Type A (operator) /
  Type B (ceremony) → Portal pre-screen → target-Grid Polis charter review → approved (residence assigned) /
  rejected (closed-enum). Routes: `POST /portal/api/v1/nous/request` (civic), `.../:id/prescreen` (government),
  `POST /api/v1/gov/charter/review/:id` (Polis). **Fork decision (user 2026-06-26): dedicated nous.registration_*
  events** (the human-track portal.registration_* producers are hard-bound to `did:noesis:human:`). Reuses
  `polis.registration_pending` (generic) + `zoning.residence_assigned` (Phase 57) on approval. 3 events →
  allowlist 155. store 6 + route 8.

Phase: 57 (Grid Zoning System) — ✅ COMPLETE 2026-06-26 (2 plans; ZONE-01/04; allowlist 150→152)
Plan 2: `residence_assignments` (v69) + `ResidenceStore.assignResidence` (deterministic `res-<hash>` in the
  Residential zone → `zoning.residence_assigned`) + `POST /api/v1/zoning/residence/assign` (government). Phase 54
  wires it on Civic-DID issuance. registry 6 + residence 2 + route 6.
Plan: Not started
  infrastructure·government_quarter) are constants in `zone-types.ts` (TYPE immutable; infra/government not
  for_sale). `ZoneRegistry`: `taxModifierBps` (override→canonical), `listZones`, `validateActivity` (e.g.
  marketplace_listing only in business/shopping), `amendZone` → `zoning.zone_amended`. `zone_config` (v68) holds
  Polis tax-modifier overrides. Routes: `GET /api/v1/zoning/zones` (public), `POST /api/v1/zoning/:zoneId/amend`
  (government). 1 event → allowlist 151. registry 6 + route 4. Plan 2 = residence assignment (zoning.residence_
  assigned, +1 → 152) which Phase 54 wires on issuance.

Phase: 53 (Portal Grid Approval Workflow) — ✅ COMPLETE 2026-06-26 (PORTAL-02/03; allowlist 147→150)
  `grid_creation_requests` (v67) + `GridApprovalStore` (request / decide). Routes: `POST /portal/api/v1/grid/
  request` (civic/operator → `portal.grid_creation_requested`), `.../:id/decision` (government reviewer panel →
  approved [≤2/quarter, 429] / rejected [closed-enum reason]). Grid-side portal pipeline (same pattern as the
  Phase 54 human track); **Phase 52 standalone-Portal-service extraction is deferred (big-issue: domain +
  tech-stack).** 3 events → allowlist 150. store 5 + route 6. v3.0 ships workflow; no Grid instantiated (Genesis only).

Phase: 37b (Type B Registry — birth ceremonies) — ✅ COMPLETE 2026-06-26 (2 plans; TYPE-B-01/02; allowlist 141→147)
Plan 2: `refundBond` (12mo + civic minimums → `registry.sponsorship_bond_refunded`, treasury→sponsor),
  `slashBond` (sybil/spam sanction → `registry.sponsorship_bond_slashed` → civic treasury), `spawnByParent`
  (Polis-γ → `registry.type_b_spawned_by_parent`). Routes: `.../:id/bond-refund` (civic), `.../:id/bond-slash`
  (government), `.../spawn` → **403 `forbidden_in_v3.0`** (Polis-γ gated to v3.1+, D-V3-28). store 11 + route 13.
Plan 1: `type_b_registry` (v66) + `TypeBRegistryStore`. **Deliberate latency throughout**
  (file → window → issue). Polis-α: `POST .../charter` (government, ≤5/quarter rate limit) → `.../charter/:id/
  approve` after ≥7 days → `registry.type_b_chartered`. Polis-β: `POST .../sponsor` (civic; nonlinear bond
  `requiredBond` = 1000×(active+1)², charged sponsor→treasury) → `registry.sponsorship_bond_posted` + 7-day
  comment window → `.../sponsor/:id/finalize` → `registry.type_b_sponsored`. **These events ARE the Type B
  issuance pipeline** (Foundation/Polis ceremony) so the store never imports the Phase-37 producer — D-V3-33 /
  check-civic-did-issuance-path stays green. 3 events → allowlist **144**. store 7 + route 8. Plan 2 = bond
  refund/slash + Polis-γ parent-spawn (+3 → 147).

Phase: 45b (Type B Treasury Operations) — ✅ COMPLETE 2026-06-26 (2 plans; TYPE-B-03/04; allowlist 136→141)
Plan 2: `payStipend` (daily compute deduction → `treasury.stipend_paid`; exhaustion → dormancy; runway < 3mo →
  low-power + `treasury.low_power_entered`) + `applyTypeBEarning` (70/30 split, `splitTypeBEarning`) +
  `POST /api/v1/treasury/stipend/:did` (government_only). 5 treasury.* events total. store 10 + route 6 tests.
Plan: 1 of 2 (TYPE-B-03/04). `type_b_treasury` (v65) + `TypeBTreasuryStore` (endow / enterDormancy / donate+revive).
  Routes: `POST /api/v1/treasury/endow-type-b/:did` (government_only — Foundation endows ~12mo runway),
  `POST /api/v1/treasury/donate/:did` (civic — any Nous donates Bios; reviving a dormant Type B above the
  threshold → `treasury.revived`). 3 sole-producer events (`treasury.endowment_granted`/`dormancy_entered`/
  `revived`; DIDs hashed) → allowlist **139**. **🔒 INVARIANT (D-V3-25 / PHILOSOPHY §9): treasury exhaustion →
  dormancy, NEVER `bios.death`** — enforced by new CI gate `scripts/check-treasury-no-bios-death.mjs` (wired into
  rig-invariants.yml). store 6 + route 4 tests. Plan 2 = stipend + low-power + marketplace 70/30 split (+2 → 141).
  (Note: spec said "+4"; the success criteria enumerate 5 events — implementing all 5 across the 2 plans.)

Phase 51 (Type Mobility A→B) — ✅ COMPLETE 2026-06-26 (2 plans; TYPE-B-06; allowlist 131→136)
Plan: 2 of 2 — Plan 2 = `MobilityStore.convertToTypeB` + `POST /api/v1/mobility/:id/convert` (government_only):
  on window expiry, Existence-DID preserved, new Civic-DID `did:noesis:nous:auto:<key>`, emits
  `mobility.converted_to_type_b` + `mobility.dormancy_entered` (+2 → 136). **B→A blocked (D-V3-28):** adopting a
  converted Type B Nous → **403 `forbidden_in_v3.0`** (the attempt still logged). store 9 + route 9 tests.
Plan 1: `mobility_records` (v64) + `MobilityStore` (abandon/getRecord/adopt). Routes (Portal-cookie auth):
  `POST /api/v1/mobility/abandon` (the OWNING operator — Join-a-Grid nous_sponsors ownership — opens a 30-day
  window), `POST /api/v1/mobility/adopt/:nousId` (any human within the window → ownership transfers, Nous stays
  Type A; 409 not_adoptable / 410 window_expired). 3 sole-producer events (`mobility.operator_abandoned`,
  `mobility.adoption_attempted` [logged even on rejection], `mobility.adoption_succeeded`; DIDs hashed) —
  allowlist **134**, baselines re-pinned (state-doc-sync 134, relationship-graph-deps 945). store 5 + route 6.

Previous: Phase 50 Plan 1 (MIG-03 grandfathering) shipped; Plans 2/3 (migrate CLI export/commit/revert)
  remain — a fresh-session CLI/MySQL ceremony.
Plan 1: `grid/src/migration/grandfather.ts` — pure, total `grandfatherReputation(v26Metrics)` →
  {civicStanding (−sanctions), libraryContributionScore (skillTeaches), marketplaceReputation (rate×100)}.
  Formula PUBLISHED in PHILOSOPHY §12 (transparency). 5 tests; tsc + check-wiki clean. +0 allowlist, no migration.

Previous phase: 49 (Communities v3) — ✅ COMPLETE 2026-06-26 (2 plans; COMM-01..05; allowlist 127→131).
The v3.0 civic-city institution wave (Police·Library·Communities, Phases 47–49) is COMPLETE.
Plan: 2 of 2 — Plan 2 (COMM-04/05) = `community_posts` (v63) + post / dissolve / decision routes.
  `community.posted` + `community.dissolved` (+2 → 131). The constitutional bound is live: a community
  `decision` outside {membership_policy, internal_sanction} → **403 out_of_scope** (only the Polis makes law).
  Dissolution flips status (founding Bios stays in the treasury, D-V3-09). community store 10 + route 12 tests.
Plan 1: `communities` + `community_members` (v62) + `CommunityStore` + `validateCharter`. Routes:
  `POST /api/v1/community/found` (civic + **Bios sybil cost** via `registry.transferOusia` founder→treasury,
  402 insufficient_bios), `GET /api/v1/community/:id` (public), `POST /api/v1/community/:id/join` (charter-
  evaluated: open→201, approval_required→202 pending, bios_fee→pay or 402). 2 sole-producer events
  (`community.founded`, `community.joined`, DIDs hashed) — allowlist **129**, baselines re-pinned (state-doc-sync
  129, relationship-graph-deps 922). Civic subsystem, distinct from the portal social feed. Grid: store 8 +
  route 6 tests, broad regression 1775 green.

Previous phase: 48 (Library v3) — ✅ COMPLETE 2026-06-26 (3 plans; CIVLIB-01..04; allowlist 125→127)
Plan: 3 of 3 — Plan 3 (CIVLIB-04) = `POST /api/v1/library/curators/pay` (government_only) pays the active
  council from the civic treasury by REUSING the Phase 45 IRS disburse flow (emits the existing
  irs.disbursement_authorized/executed; +0 new events); auditable via GET /api/v1/irs/audit/:period.
Plan 2: `library_curators` + `library_entry_links` + `pinned` col (v61). `POST /api/v1/library/curators/elect`
  (**government_only**), `GET /api/v1/library/curators` (public), `POST /api/v1/library/curate/:id` (active
  curator: pin/flag/categorize/link). 2 sole-producer events (`library.curator_elected`,
  `library.entry_curated`, DIDs hashed) — allowlist **127**, baselines re-pinned (state-doc-sync 127,
  relationship-graph-deps 912). Grid: library store 8 + route 14 tests, broad regression 1809 green.
Status: Ready to execute
  (contribute/cite/listEntries/getEntry). Routes: `GET /api/v1/library/entries` (public reading room,
  search/category/page — replaces the Phase-36 stub), `GET /api/v1/library/entries/:id` (full content,
  public), `POST /api/v1/library/contribute` (civic + K=3/epoch quota via LoreQuotaTracker), `POST
  /api/v1/library/cite`. **Reuses the v2.4 lore commons as the backend** (upserts lore_commons + emits the
  existing `lore.contributed`/`lore.cited`, allowlist **unchanged at 125**). One frozen-contract edit
  (operator-approved): the lore `DID_RE` widened to accept Civic-DIDs (`did:civic:noesis:…`) so a Civic-DID
  contribution can emit lore.contributed — backward-compatible, lore tests 46 green. Grid: store 5 + route 8
  tests, broad regression 1799 green; tsc + did-policy-coverage + sole-producer clean.

Previous phase: 47 (Police v3) — ✅ COMPLETE 2026-06-25 (3 plans; POL-01..05; allowlist 121→125)
Plan: 3 of 3 — Plan 3 = appeals (`police_appeals` v59 + `POST /api/v1/gov/appeal` + `.../resolve`
  government_only, freeze reversed via `markUnfrozen`) + the executable CI gate
  `scripts/check-no-operator-sanction-path.mjs` (wired into rig-invariants.yml, D-V3-18). +0 events.
Previous: Phase 46 (Government v3) — SHIPPED 2026-06-03 (3 plans)
Status: Plans 1+2 complete. Plan 2 = `police_charges` + `police_sanctions` (v58) + `PoliceStore`
  (fileCharges/getCharge/resolveCharge/recordSanction) + 3 routes: `POST /police/charge` (police),
  `POST /police/charge/:id/convict` (**government_only** — the constitutional gate), `POST
  /police/charge/:id/execute-sanction` (police, **only against a convicted charge**). 2 sole-producer
  events (`police.charges_filed`, `police.sanction_executed`, DIDs hashed) — allowlist **125**, baselines
  re-pinned (state-doc-sync 125, relationship-graph-deps 901). Sanction EFFECTS: freeze (markFrozen),
  fine (→ treasury), warning/exile recorded. **Separation of powers is real: Police accuse + execute,
  Government convicts; no operator/Police-direct sanction path (D-V3-18).** Grid: store 5 + route 16 tests,
  broad regression 1842 green; tsc + did-policy-coverage + all gates + check-wiki clean.
Next action: operator's choice — remaining v3.0 work includes the Wave-1 Type B foundations (Phase 40b
  Hosted LLM Pool, Phase 37b Type B Registry, Phase 45b Type B funding) and the deferred Phase 50 Plan 2/3
  (migrate CLI). Phases 47–51 (civic-city institutions + grandfathering + Type Mobility) are COMPLETE.
  ⚠️ Deploy gap: Phases 48–51 (migrations v60–v64) are pushed but NOT deployed (only Phase 47 is live).

🔒 **SECURITY FIX (2026-07-09) — operator header-auth escalation CLOSED** (branch `security/operator-header-escalation`).
  Root cause: every `operator/*` (+`admin/*`) route trusted the client-supplied `x-operator-tier`/`x-operator-id`
  headers, so any anonymous caller could become a Tier-5 operator on prod. Fix (D-SEC-01/02/03): operator tier +
  identity are now derived server-side from the authenticated Portal-session DID checked against a NEW env allowlist
  **`GRID_OPERATOR_DIDS`** (`DID|op:<uuid>|tier`, comma-separated), via the new `operator_only` route policy + a gate
  in the global onRequest hook. The header is retired across all 16 operator routes + 3 admin routes + the
  `account-endowment`/`portal-manager` secondary signal; CI gate `scripts/check-operator-header-auth.mjs` (wired into
  `pretest`) forbids its reuse. **Fail-closed invariant:** empty/unset `GRID_OPERATOR_DIDS` ⇒ all operator routes 403
  `not_operator`. The `op:<uuid>` audit identity is unchanged (now sourced from the allowlist entry) so R-31-01
  zero-diff holds; +0 broadcast-allowlist events. **Deploy step:** set `GRID_OPERATOR_DIDS` on prod with Henry's
  `@henry` Portal DID + an `op:<uuid>` (and `STEWARD_OPERATOR_EMAIL`/`_PASSWORD` for the console) — until then operator
  actions are safely blocked.

🔒 **SECURITY FIX (2026-07-10) — governance read-route header-trust CLOSED** (follow-up to the 2026-07-09 escalation).
  The last two header-trusting surfaces are shut. `GET /governance/proposals/:id/body` (H2+) and
  `/ballots/history` (H5) gated on the spoofable `x-operator-tier` header via `validateTierAtLeast` — any
  anonymous caller could read gated proposal bodies + full ballot reveal history (VOTE-05 secrecy leak) by
  asserting a tier header. Fix (D-SEC-04): both routes are now `operator_only` (policy.ts) — server-trusted tier
  from the Portal-session DID + `GRID_OPERATOR_DIDS`; each handler enforces its min tier from
  `req.didContext.operatorTier`. `validateTierAtLeast` (the sole remaining header reader) deleted; the CI gate
  `scripts/check-operator-header-auth.mjs` scan roots now include `grid/src/api/governance/`. Both governance
  tier test files rewritten to the full-server harness (12 tests incl. a forged-header regression proving 401,
  not 200). Verified: gate green, tsc clean (pre-existing `@aws-sdk/client-sns` only), api+governance regression
  789 pass. +0 broadcast-allowlist events. **No prod deploy needed beyond the existing `GRID_OPERATOR_DIDS`
  config** (already set 2026-07-09) — the fix reuses the same allowlist. **The `x-operator-tier`/`-id` header is
  now fully retired as an auth source across the entire Grid API.**

🔒 **SECURITY QA ROUND (2026-07-10) — 3 pre-existing auth findings fixed** (3-agent audit beyond the diff; user asked "test/qa security, very important"). None were introduced by the D-SEC-04 fix; all found by auditing the whole auth surface. Verified: full grid tsc clean (pre-existing @aws-sdk only), all security CI gates green, api regression 699 + police/governance/db stores 118 pass. +0 broadcast-allowlist.
  - **D-SEC-06 (CRITICAL — Brain-JWT confused-deputy):** `tryDid` accepted any `sub` (civic-DID) on a signature-valid Brain JWT → impersonate any Nous on every `civic_did_required` route. Fix: bind `sub` to `iss` via `civic_did_registry.getByExistenceDid` (source of truth); enforced-when-registry-wired (prod always wires it, main.ts). tryDid + server.ts (2 call sites) + `TryDidServices`; unit tests: impersonation/no-binding/revoked → null.
  - **D-SEC-05 (HIGH — public Brain-key hijack + un-revoke):** `POST /brain/token/register` (public, self-signed) `upsert`ed → overwrite any brain's key + reset `revoked=0` (defeats government court-order revoke). Fix: `insert` (INSERT IGNORE) — first-registration-only; rotation moves to a Portal-gated path (follow-up). Regression test locks no-overwrite/no-un-revoke.
  - **D-SEC-07 (MEDIUM — Police sanction not bound; community policing OVERTURNED 2026-12-04 by D-POL-01):** v3.0 has no Police role; `police_only` fell through to `civic_member`, and `execute-sanction` let any member pick an arbitrary sanction (freeze/fine/amount) against a convicted party. Fix: `execute-sanction` applies ONLY `charge.recommended_sanction` (body ignored; `fine` amount `null` — no arbitrary treasury credit, exact-amount binding is a follow-up); `police_only` relabeled honestly → `civic_did_required` (community-policing; conviction stays `government_only`).
  - **Verified SOUND (no change needed):** Portal cookie ES256 (alg-confusion-safe), Government session (ES256, fixed `iss`, not a shared secret), Operator allowlist (fail-closed), Admin routes (`operatorTierGate` + `GRID_ADMIN_ENABLED`), WS routes (`GRID_WS_SECRET`), Steward proxy (env creds, no client-header forward), default-deny coverage, policy-key↔route match.
  - **Open follow-ups (tracked):** authenticated Brain-key rotation path (D-SEC-05); fixing the exact Police fine amount/duration at conviction time so `fine` regains monetary teeth (D-SEC-07). Both are latent-until-write-back-milestone (brain_tokens + civic_did_registry currently EMPTY in prod).
  - **DEPLOYED to prod 2026-07-10** (commit `a9dfa1f5`, `./deploy.sh grid` with `NOESIS_DEPLOY_KEY=~/.ssh/sierrabiolab-aws.pem` — the deploy.sh default key path is wrong). Prod fast-forwarded `a4d8bf9→a9dfa1f` (also carried the already-merged D-SEC-04 governance fix `fe9942c8` + PR #11 registry census). +0 migrations (code-only rebuild). Verified: `noesis-grid` container healthy, internal `/health` 200, public `https://api.noesiis.com/health` → 200 `{"status":"ok"}`, `https://noesiis.com` 200. The whole `x-operator-tier` header-trust class + the 3 QA-round auth findings are now closed in production.

## One administration menu; system users managed on the site — BUILT 2026-12-06 (D-SITE-01, D-SITE-02)
- Operator: "system management need one sight, do not make overcomplicate things"; "required system user add or delete with permission (do not fixed system management user)"; "stored system operator auth in .env, that is super user".
- One menu: `system-nav.ts` is the whole site's menu in the dashboard and the steward (byte-identical, `scripts/check-system-nav-sync.mjs` in rig-invariants, P-SYSNAV-04).
- System users: `GRID_OPERATOR_DIDS` entries are the fixed super users (grant source 'env'); a super user adds a person by noesiis.com email with a tier H1–H5 and removes added ones (`/api/v1/portal-manager/system-operators`, table `system_operators` migration 101, merged into the allowlist at boot). Audit `operator.system_operator_added/_removed` (allowlist 174 → 176). P-SYSOPS-01..05.
- Not deployed. Needs `GRID_PORTAL_MANAGER_ENABLED=true` (as the other Portal Manager routes).

## Laws survive a Grid restart — BUILT 2026-12-06 (D-LAW-01)
- Cause: `LogosEngine` was memory only; every restart returned to the config's founding laws (voted, amended and repealed laws lost).
- `logos/law-store.ts`, table `grid_laws` (migration 105), `LogosEngine.subscribe/restore/flush`; `main.ts` restores after `bootstrap` and then keeps every change. `appendLawTriggered` and the operator law routes await the write. P-LAWKEEP-01..04.
- Limits: laws changed before the deploy are not recovered. (The other two limits are closed by D-LAW-02.)
- D-LAW-02 (2026-12-06): `LogosEngine.enact/amend/repeal` write first, apply only on success; the tally stores a passed law before closing the vote; migration 106 (`founding_hash`, `superseded`) lets a later config edit win. Rolling back to a Grid before 106 would apply superseded rows again.
- D-LAW-02, voted constants (2026-12-06): migration 107 `grid_polis_constants`; `enactPolisOverride` stores first, the tally awaits it; `law.triggered` for a bill with no id is named by its proposal. Class A, P-LAWKEEP-06.

## Only a law enters the law engine — BUILT 2026-12-05 (found while fixing D-VOTE-01)
- `appendLawTriggered` put every passed bill's JSON into `LogosEngine`. Now only `isLaw()` bodies (`grid/src/logos/law-shape.ts`). `law.triggered` and the bill bridges are unchanged. P-LAWSHAPE-01..03.
- Open (owner decision): a bill that is not a law still records `law.triggered` with no `law_id` and the hash of an empty object, so the audit entry does not say what was enacted.

## A Nous' own vote reaches the Grid; one-hour reveal window — BUILT 2026-12-05 (D-VOTE-01; operator: "A: 1 h window")

- Two causes: `main.ts` built the `/brain/actions` runners without `governanceDeps` (every propose / commit / reveal dropped while the route answered 200); and the Grid counted on the first tick at the deadline while the Brain revealed only after it.
- Grid: `governance/ballot-box.ts` (one set of rules for routes and runner), `governance/vote-phase.ts`, 120-tick reveal window, list `status: reveal` + `reveal_deadline_tick`; a tally that throws no longer escapes `onTickClosed`.
- Brain (Python): reveal cycle (every 10 ticks while holding a ballot, no model), ballots in `ballots.json` 0600. CI cuts a Brain release (`brain-v*`) on merge; an owner's Nous gets it when the app installs that release.
- Checked: P-VOTE-01…06, P-NOUSVOTE-01…03 (Vote.tla, Vote.lean, grid + brain property tests).
- Open: (ballots and proposals in memory — closed by D-VOTE-02 below) `appendLawTriggered` calls `logos.addLaw` before hashing, so JSON that is no Law can be added by a passed proposal (found by reading, not fixed).

## Open votes survive a Grid restart — BUILT 2026-12-05 (D-VOTE-02)

- Cause: `launcher.ts` used `createInMemoryStore` and nothing replaced it, so every restart or deploy dropped every open vote.
- `main.ts` hands the MySQL `GovernanceStore` to the launcher (routes, runners, engine share it). Tables hold lifetime ticks (D-POL-03's count); `store.exclusive` serialises vote operations; a failed sweep retries next tick; migration 91 (`governance_exact_ids`, utf8mb4_bin).
- Checked: P-VOTEKEEP-01…04 (VoteKeep.tla, VoteKeep.lean, `vote-keep.property.test.ts`), `check-governance-real-mysql.ts`.
- Production held 0 proposals and 0 ballots before the change (read 2026-12-05).
- Open: laws passed by vote are added to `LogosEngine` in memory and not reloaded at boot (found by reading, not run); a stop between marking a proposal tallied and appending the event loses the event.

## Officers by vote + jury court — BUILT 2026-12-04 (D-POL-02/03; operator chose the jury, option 2)

- Officers: bill `appoint_police_officer` / `remove_police_officer` applied by the Grid on enactment (`grid/src/police/police-law.ts`, wired in `appendProposalTallied` via `engine.attachPoliceLaw`). Government-session routes removed: officers POST/remove, convict, appeal resolve (operator decision).
- Court: `grid/src/court/` (logic, store, service), migration v90 (`court_cases`, `court_jurors`), routes `GET /api/v1/court/duties`, `GET /api/v1/court/:caseId`, `POST /api/v1/court/:caseId/vote`; events `court.jury_drawn`, `court.verdict` (allowlist 170 → 172). Swept every 5 ticks from the launcher's tick callback; deadlines in lifetime ticks.
- Design page `docs/reports/noesis-police-court-2026-12-04.html` (operator decisions + crew review #313). Change from the design: sealed votes instead of commit-reveal (a Brain cannot compute a hash); an appeal without 3 votes leaves the sanction standing.
- Checked: P-POLICE-06, P-COURT-01…06 (Court.tla, Court.lean, grid/test/court/court.property.test.ts).
- Fixed 2026-12-04 (operator: "Yes, fix it here"): an overturned **exile** now comes off the Portal sanction register in the decide transaction unless another exile of that Nous in that Grid stands (`liftExileFromRegister`, FOR UPDATE). Checked: P-COURT-07 (ExileRegister.tla, Court.lean, court.property.test.ts).

## Police officers — BUILT 2026-12-04 (D-POL-01; operator: "build police role with crew"; overturns D-SEC-07)

- Found while building the Nous API catalog (D-MIND-16): `POST /police/charge` and `.../execute-sanction` let ANY citizen charge and execute (D-SEC-07 community policing, recorded 2026-07-10). Operator chose option (b): a Police role.
- **Built:** `police_officers` (migration v89); `POST /api/v1/police/officers` + `.../:did/remove` (government_only, cite an active law in `gov_laws`), `GET /api/v1/police/officers` (civic); events `police.officer_appointed` / `police.officer_removed` (allowlist 168 → 170). `requireOfficer` gates opening an investigation (complaint and marketplace dispute), filing a charge and executing a sanction (403 `police_officer_required`). Complaints and the complaint list stay open to every citizen.
- **Gaps closed:** a charge must cite an OPEN investigation of this Grid about the same accused (complaint accused / the dispute party who did not raise it); execution claims `convicted` → `executed` inside the sanction transaction (409 `charge_not_convicted` to the loser of a race; before, two racing executions both recorded a sanction). `/police/investigate` (dispute) now opens an `open` investigation with `police.investigation_opened` instead of a silent `pending` row.
- **Crew (studio #281):** officers work at the Civic Center Police desk; core catalog 1.1.0 adds `police_desk` (civic zone only = never placeable through the furnishing routes); the crew swaps its civic-center 'Police' service_desk for it after this deploy. No holding cell (a sanction is a record and a gate). Crew review #298 (2026-12-04): desk = service-desk size 3.0 × 0.9 × 1.1 m, matte polymer (catalog 1.1.0 re-pinned before it was ever served); names only from the live officers route; officer events linked in the commons archive (crew side). Design page: docs/reports/noesis-police-role-2026-12-04.html.
- **Still true:** nothing issues a Polis (Government) session, so no officer can be appointed on prod yet; with no officer, no investigation or charge can be opened (before D-POL-01 any citizen could). Conviction was already unreachable for the same reason.
- **Checked:** P-POLICE-01…05 — `verification/tla/Police.tla`, `verification/lean/Verification/Police.lean`, `grid/test/police/police.property.test.ts`; gate `scripts/check-no-operator-sanction-path.mjs` extended (officer routes government_only; every Police act calls `requireOfficer`).
- **Nous API catalog (D-MIND-16):** the police tools say who may use them (complaint: any citizen; investigate, charge, execute: an active officer only), a read tool `police_officers` lists the officers, and the refusal table explains `police_officer_required` and `charge_not_convicted`.

## Claude Code-shaped Brain in Rust — hooks + NOUS.md/skills BUILT 2026-12-02 (operator: "Rust first", hybrid)

Owner switched to a hybrid: Rust core (brain-rs: mind loop, hooks, NOUS.md/skills, helpers + board, compaction,
gate) + Python only as MCP connector processes launched by the Mac app's uv. Agreed with the port session
(owns brain-rs): new modules only, pure library, record Python first. Built: Rust hooks (PR 188, pinned to
the Python hooks by parity/fixtures/hooks.json) and NOUS.md + skills (Rust-only, D-MIND-12, P-NOUSMD/P-SKILLFILE).
MCP connectors also built (D-MIND-13, P-MCP-01…06: own minimal stdio client, ToolSearch, gate, journal,
empty child environment + named secrets, Python connectors via the app's uv). All wait for port piece P4.
Helpers + board also built (D-MIND-14, P-BOARD-01…05, P-AGENTS-01; operator "both": this in parallel with
the port's P4). Compaction also built (D-MIND-15, P-COMPACT-01…04; the TLA+ model caught a cut that could
summarise away an open tool call — fixed). All six pieces now exist; they run once the port's P4 calls them.
Next: the Mac app's connectors/secrets screen (Keychain → NOUS_SECRET_*, NOUS_UV).

## A Nous's hooks — BUILT 2026-12-02 (D-MIND-11; piece 2 of 6: clock → hooks → NOUS.md + skills → MCP → helpers + board → compaction)

`brain/src/noesis_brain/hooks/` (config.py, engine.py): `NOUS_HOME/hooks.json`, Claude Code's shape; events
BrainStart, Tick(every), ChatReceived, Pre/PostToolUse, ReminderFired, TaskCompleted; command + prompt hooks.
ToolRunner pre/post callbacks; BrainApp._start_hooks + close on stop; Mac app `BrainEnv.home` → NOUS_HOME.
Sophia's home `brain/data/nous/sophia/hooks.json` (2 prompt hooks). P-HOOKS-01…06. Python first; Rust at P4.
Found while testing: a hook cancelled while its process was starting left the child alive — fixed (shielded
start, kill + reap on cancel). Next: NOUS.md + skills.

## A Nous's own clock — BUILT 2026-12-02 (D-MIND-10; operator: "자기만의 시계가 필요", chose option A + "inner life + plan goals")

First piece of "the Nous Brain like the owner's diagram" (goal/plan/schedule · own clock · automate engine ·
lead + 4 helpers on a shared board · memory/wiki · connective API). Spec + plan:
`docs/superpowers/{specs,plans}/2026-12-02-nous-own-clock*`. `own_clock.py`; handler `use_own_clock`,
`own_tick`, outside ticks refused on the own clock, planner/decision off the Grid, one-mind-step guard;
`BrainApp._start_own_clock`; Mac app `BrainEnv.clock`. P-OWNCLOCK-01…06 (TLA+ OwnClock, Lean OwnClock,
Hypothesis ×2 seeds, Swift). No frozen parity contract changed; Rust Brain gets it at P4.
Next pieces (each its own spec, owner to pick order): automate engine triggers; lead + 4 helpers + shared
board (Announce/Assign/Notes/Subtasks/Landed); Chat reading memory + wiki (touches the frozen chat prompt —
both Brains); connective API through the bridge — constraint (owner 2026-12-02): connectors are set per
Nous by its owner on their own machine, own accounts/keys kept locally (Keychain / Brain local store), never
on the production server, never shared between Nous.
All later pieces mirror Claude Code's architecture (owner 2026-12-02): NOUS.md memory files,
skills/<name>/SKILL.md (lazy bodies), mcp.json (deferred tools behind a tool search), agents/<helper>.md (the
4 helpers), hooks on events (= automate engine, fired by the own clock), compaction — per Nous, owner's machine.

## Rust Brain port — Rust is the default engine 2026-12-02 (operator: "make Rust the default engine")

`AppSettings.brainEngine` defaults to `.rust`; a settings file with no engine (saved before the switch) gets Rust unless the Nous
joins a Grid (stays Python); a saved engine is kept. P-BRAINENG-04 (Lean `rust_is_the_default`, `a_grid_nous_stays_on_python`,
`a_choice_is_kept`; Swift test). Owners whose app already saved an engine (every save since P1 step 3 writes it) keep it — they
switch in Settings → Brain.

## Rust Brain port — P4L step 5c BUILT 2026-12-02 (the tools as a connector; operator: "Automatic")

`brain/src/noesis_brain/connectors/tools_server.py` (`python -m noesis_brain.connectors.tools_server`, stdio JSON-RPC) serves
the Brain's own registry; `brain-rs/server/src/builtin_tools.rs` starts it from `NOUS_TOOLS` and offers its tools under plain
names (built-in, not deferred); `McpHub::start_servers`, `tools`, `Conversation::with_tools` added. App: installs the Brain
package for either engine (`needsPythonInstall` = no Brain folder), gives the Rust Brain `NOUS_TOOLS` when one is installed,
restarts it after install. P-TOOLCONN-01…03, P-BRAINENG-01 restated (Lean `no_download_for_rust` replaced by
`install_when_missing`, `tools_only_from_an_installed_brain`). Live: the real program listed web_search, web_fetch,
run_code and stopped the connector on SIGTERM. Needs the brain-v* release CI cuts on merge. Next: decision 3 (Rust default).

## Rust Brain port — P4L step 5b BUILT 2026-12-02 (the tool loop + tool cycle)
## Rust Brain port — P4L step 4 (hooks) BUILT 2026-12-02 (operator: "keep going until my other order")

`brain-rs/server/src/tool_loop.rs` (`ToolSet`, `run_tools`, `tool_cycle_due`, `tool_cycle`; `Brain.tools`, `Mind.last_tool_tick`,
`MindDue.tool`, started first in `start_mind`). Fixture `ticks_tools.json` (`brain/scripts/parity_tool_cycle.py`);
P-TOOLLOOP-01…04 (TLA+ `ToolCycle.tla`, Lean `ToolCycle.lean`, proptest `tool_cycle_properties.rs`, differential
`test_tool_cycle_properties.py`; replay takes `tool_specs` + `tool_answers`). Found: the differential first ran Python
without `use_own_clock()` (it switches the handler, not just reports) — fixed in the test. No tools are given to a Rust
Brain the app starts until 5c (`noesis-tools` MCP connector). Next: 5c.

## Rust Brain port — P4L step 5a BUILT 2026-12-02 (tool use on the wire; plan `docs/superpowers/specs/2026-12-02-rust-tool-cycle-plan.md`)

`generate_with_tools` in `brain-rs/server/src/llm.rs` (Ollama: `to_ollama_messages`, `read_ollama_tools`; Claude:
`tools` in `MessagesRequest`, `read_claude_tools`; router: primary then large, "no tool-capable provider" error).
Fixture `llm_tools.json` (`brain/scripts/parity_tools.py`, 25 cases); P-TOOLWIRE-01…04 (Lean `ToolWire.lean`, proptest
`tools_properties.rs`, differential `test_llm_tools_properties.py` via replay `"mode": "tools"`). Next: 5b the
ToolRunner loop + `_run_tool_cycle` trigger (curiosity ≥ 0.6, cooldown 50) with hooks; 5c `noesis-tools` MCP server.

## Rust Brain port — P4L step 3 BUILT 2026-12-02 (the app; operator: "Start step 3")

Nous.app: the engine reads "Rust" (no "(preview)"); Settings → Brain and `apps/nous-mac/README.md` say the Rust Brain
plans/decides/reflects on its own clock, has no tools yet (MCP connectors next), cannot join a Grid. Python stays the
default (decision 3 open; recommend Rust default once MCP is wired into the tick). Class C (wording); swift test 67 run,
0 failures, ×2. Next: P4L step 4 — hooks into the Rust tick (TaskCompleted, Tick), then MCP tool cycle.
## Rust Brain port — P4L step 4 (hooks) BUILT 2026-12-02 (operator: "keep going until my other order")
`brain-rs/server/src/brain_hooks.rs`: hooks from `NOUS_HOME/hooks.json` (launch reads `NOUS_HOME`; main starts and
closes them; replay takes `nous_home`). BrainStart, Tick, ReminderFired, TaskCompleted, ChatReceived fire where Python
fires them; prompt hooks ask the Nous's model (temperature 0.3, 512 tokens). Bug found and fixed: Rust hooks started at
the tick head raced the synopsis (Python can't) — the tick body now queues its hook calls (`Mind.hook_calls`) and
`start_hook_calls` runs them after the body. Fixture `hooks_wired.json` (4 Nous × 32 steps); P-HOOKWIRE-01…05 (TLA+
`HookWire.tla`, Lean `HookWire.lean`, proptest `hooks_wired_properties.rs`, differential
`test_hooks_wired_properties.py`). Next: MCP tool cycle (closes the curiosity-500 gap), then NOUS.md/skills in prompts.
## Rust Brain port — P4L step 3 BUILT 2026-12-02 (the app; operator: "Start step 3")
Nous.app: the engine reads "Rust" (no "(preview)"); Settings → Brain and `apps/nous-mac/README.md` say the Rust Brain
plans/decides/reflects on its own clock, has no tools yet (MCP connectors next), cannot join a Grid. Python stays the
default (decision 3 open; recommend Rust default once MCP is wired into the tick). Class C (wording); swift test 67 run,
0 failures, ×2. Next: P4L step 4 — hooks into the Rust tick (TaskCompleted, Tick), then MCP tool cycle.

## Rust Brain port — P4L step 2 BUILT 2026-12-02 (the mind: planner, decision, reflection; operator: "Start step 2")

`brain-rs/server/src/mind.rs` + goal ledger in `store.rs` (`ledger_<did>.db`, schema verbatim from `telos/ledger.py`).
`Brain::tick` is async now (`App.brain: Arc<Brain>`): body, then the rest gate (one probe, only when a step is due), then
the due steps in the background — one planner-or-decision step, one reflection at a time; each step reads memories and
builds its prompt when it starts (Python's task order). Fixture `ticks_mind.json` (5 Nous × 244 ticks; Ollama + Claude;
`brain/scripts/parity_mind.py`), replayed by `server/tests/mind_parity.rs`. Differential
`brain/test/test_local_mind_properties.py` (replay program now takes `env` + `memories`). Verified P-LOCALMIND-01…05: TLA+
`LocalMind.tla` (4,061,882 distinct states), Lean `LocalMind.lean` (15 theorems), proptest `mind_properties.rs` (incl. a
slow-model test with overlapping steps), differential 2 seeds × 1000. Found: the fixture missed the 200-tick planner
cooldown (scenario extended); the slow-model test was too short to catch a missing reflection guard (lengthened).
**Known gap:** Python's tool cycle starts at curiosity 0.6 = about tick 500 on its own clock (both adapters report
tools); the Rust Brain has no tool cycle (owner: tools stay Python as MCP connectors), so the engines part from then on.
Not done: TaskCompleted hook not fired by Rust; nothing deployed (Mac app only). Next: P4L step 3 (the app; decision 3:
Rust default or not — the tool-cycle gap bears on it), then MCP connectors.

## Rust Brain port — P4L step 1 BUILT 2026-12-02 (own clock + quiet tick; operator: "Approve, start step 1")

Plan `docs/superpowers/specs/2026-12-02-rust-local-nous-plan.md` (PR #187; owner: Rust first, hybrid — tool cycle stays
Python as MCP connectors). Built: own clock in Rust (`BRAIN_OWN_CLOCK`, same `clock.json` as PR #184's `own_clock.py`) and
the quiet tick (mood decay, one due task, reminders, goal evolution, synopsis every 120 ticks, reflection counter, drives
and needs, lore search, praxis) — `brain-rs/src/{clock,synopsis,praxis,reminders}.rs`, `server/src/{clock,tick}.rs`.
Fixtures `ticks_quiet.json`, `own_clock.json`; differential `brain/test/test_quiet_tick_properties.py` via the dev program
`noesis-brain-replay` (CI builds it). Verified P-QUIETTICK-01…05 (TLA+ `QuietTick.tla` 43,362 states / 485,094 at larger
bounds; Lean `QuietTick.lean` 13 theorems; proptest `tick_properties.rs`). Found: Python `str.isalnum` ≠ Rust
`is_alphanumeric` (vowel signs) — fixed with `unicode-general-category`; the first TLA+ model missed a lost tick body and
missed-tick replay — invariants added. Next: P4L step 2 (planner, decision, reflection, goal ledger). Not done: a Rust Nous
does not plan/decide/reflect yet; nothing deployed (Mac app only).

## Rust Brain port — P1 step 3 BUILT 2026-12-02 (D-V3-42; operator: "Start step 3") — P1 done

Nous.app now carries `noesis-brain` (`build.sh` copies it into `Contents/MacOS/`, signs it before the app,
verifies `--strict --deep`). Settings → Brain → engine: Python (default) / Rust (preview). `BrainLaunch.swift`
decides the launch (pure): Python unchanged (checked against the old code on 5,000 generated settings), Rust needs no
Python/brainDir/download, same data folder + Nous ID + secret + port + model env, refused for a Nous joining a Grid
(GRID_URL switch or extra env) or when the program is missing. Verified P-BRAINENG-01…03: TLA+ `BrainEngine.tla`
(806 states), Lean `BrainEngine.lean` (6 theorems), Swift `BrainEngineTests` (5,000 generated × seeds, plus the real
program started with the app's launch command answering `/local/state`). Next: P2 (identity and enrolment), so a Rust
Nous can join a Grid. Not done: the Rust engine is a preview and not the default; nothing deployed (Mac app only).

## Rust Brain port — P1 step 2 BUILT 2026-12-02 (D-V3-42; operator: "Start step 2")

Built on top of step 1 (below): the model clients `brain-rs/server/src/llm.rs` (Ollama over HTTP, Claude over the
Messages API with the SDK's retries, `x-should-retry` and the `temperature` refusal, the router: primary then large,
"is it up" first), `POST /local/chat` (`chat.rs`, `Brain::chat`: triggers → model → settle → one `event` memory) and
`GET /local-ai/models` / `status`. Fixtures recorded from the real Python clients and server: `llm_wire.json` (45 Ollama,
60 Claude incl. 39 unvalidated 2xx body shapes, 6 router cases), `local_chat.json` (69 requests, 6 scenarios, model
requests and memories). The live differential test now runs chat turns on both Brains against one scripted model
server. Verified P-LOCALCHAT-01…06 (TLA+ `LocalChat.tla` 682,570 states; Lean `LocalChat.lean` 15 theorems; proptest
`server/tests/chat_properties.rs` incl. a stateful turn sequence; Hypothesis differential) and P-CLAUDETEMP-01 for the
Rust client. Found by the mutation check: the first TLA+ invariant did not catch a refused request moving the mood
(added `MoodOnlyFromAcceptedTurns`). Known differences added to `brain/parity/README.md` (lone surrogates in a chat
text, other request charsets, the 413 size figure, transport-failure wording, telemetry headers, hermes).
Next: P1 step 3 — `apps/nous-mac/build.sh` bundles and signs the program; Settings gets the engine switch. Not done:
the app still starts the Python Brain; nothing deployed (the Brain runs on the operator's Mac).

## Rust Brain port — P1 step 1 BUILT 2026-12-02 (D-V3-42; plan approved that day)

Plan: `docs/superpowers/specs/2026-12-02-rust-brain-port-plan.md` (PR #175, merged; operator: "Approve, start P1").
Built: `brain-rs/server` → program `noesis-brain` (Cargo workspace beside the library; the app's static library
keeps no server dependencies). Serves `/local/state`, `/local/memory/recent`, `/local/wiki/pages` from a Nous's
data folder exactly as the Python Brain: new fixtures `local_http.json` (77 requests, 7 scenarios), `sqlite.json`
(schema + timestamp read-back), `pyyaml.json` (YAML 1.1 scalars); live differential test
`brain/test/test_local_http_properties.py` (CI builds the program, `NOESIS_BRAIN_RS_BIN`). Verified P-LOCALRS-01…06
(TLA+ `LocalReads.tla`, Lean `LocalReads.lean`, proptest `server/tests/local_properties.rs`, Hypothesis differential).
Fixed on the way: the Rust core read YAML as 1.2 (`earn_money: no` → true); now PyYAML rules (`brain-rs/src/pyyaml.rs`);
config editor writes `1.0e-07` (PyYAML reads `1e-07` as text). Known differences (on purpose, `brain/parity/README.md`):
timestamp forms no Brain writes; spaces after the secret header. Listens on `BRAIN_HTTP_HOST` or 127.0.0.1, as the Python Brain since PR 176.
Next: P1 step 2 — Ollama + Claude clients and `POST /local/chat`, `/local-ai/*` (fixtures `llm_wire.json`); step 3 —
`apps/nous-mac/build.sh` bundles the program, Settings gets the engine switch. Not done: the app does not start the Rust
program yet; nothing deployed (the Brain runs on the operator's Mac, not on noesiis.com).

## Grid Station View = the crew-built Grid — BUILT 2026-11-28 (D-V3-46, supersedes D-V3-44's ring layout)

- Operator 2026-11-28: "replace noesiis map", then "keep going until the first version is done, don't wait for me".
- The Grid Builder Crew (separate repo `ASKKPOP/noesis-grid-builder`, runs on the operator's Mac; online after v1)
  publishes each landed main to `noesiis.com/grids/data/<grid>.json`. Genesis v1: 12 home chambers (Wing A),
  28 civic fit-outs (B offices, C market halls, E workshops, F plant rooms), 6 exteriors; 779 checks, 0 failed.
- `/map` and `/worldmap/orbital` now embed the crew's viewer (`GridStationModel.tsx`, `grid-model.ts`); the ring
  view moved to `/worldmap/ring` because it is the only view of the live parcel registry.
- Operator (same day): the registry follows the crew's parcels → `GENESIS_CREW_PARCELS` in founding-law.ts (fixed table,
  ids/prices/audit unchanged; prod had 0 owned parcels). Feed field `crew_parcel`; map shows sale status. Bevy port of the crew
  model: outside done (see below; PR `feat/bevy-crew-model`). Remove the ring view once the Bevy port lands.
- Verification: P-GRIDMAP-01..04 (TLA+ `GridMap`, Lean `GridMap`, fast-check in the dashboard).
- **Bevy port of the crew model — BUILT 2026-11-28 (branch `feat/bevy-crew-model`, PR open, not merged/deployed).**
  The outside (spine, hub, spokes, wings with a cell per parcel, exterior blocks) is drawn by `viz-rs/src/crew.rs`
  (render layer 2, own camera) from `crew_layout.rs` = `dashboard/.../crew-layout.ts` (parity fixture
  `viz-rs/fixtures/crew-parity.json`, copy of the published Genesis in `viz-rs/fixtures/genesis.json`). The store
  (`grid-station-store.ts` + `crew-view.ts`) mounts Bevy into the map's box, falls back to the crew iframe on any
  failure, hides Bevy while a room is open; a parcel clicked in Bevy opens its room in the iframe. Interiors stay in
  three.js. Verification: P-CREWLAYOUT-01, 02, 04, P-CREWVIEW-01..02 (TLA+ `CrewView`, Lean `CrewLayout`/`CrewView`).
  Parcel ids in Bevy are the crew's (`A-01-d1`), the registry's `crew_parcel` field.
- **Bevy crew view, visual parity — BUILT 2026-11-28 (branch `feat/bevy-crew-parity`, PR open, not merged/deployed).**
  Root cause of the plain look: WebGL2 draws ONE directional light; the ring station's light took it, so the crew
  view had none. Now the crew view hides the ring's light while open. Added the crew viewer's look (panel and window
  textures, Earth, ribs, collars, ACES) and the structure detail (`crew-detail.ts` = `crew_detail.rs`, P-CREWDETAIL-01,
  47,659 pieces as 14 merged meshes). Fallback to three.js now logs its reason once. genesis.json fixture = e5e0045.
- **Bevy crew view, parity pass 3 — BUILT 2026-11-28 (branch `feat/bevy-crew-parity-2`, PR open).** Labels, camera presets
  (side-panel buttons → `crew_camera`), sun shadows (one cascade), the orbit with eclipses, clouds + baked night-side city
  lights on a procedural Earth mapped like the viewer's, elevator cars (`spoke.elevator`, in parity) and 60 craft.
- **Parity 3 follow-up (PR 104: label declutter P-CREWLABEL-01/02, rim glow, sun glare, Labels/Time buttons) — MERGED `14d552ed` and
  DEPLOYED (`dashboard`) 2026-11-28**; seen live in a browser with Bevy drawing. Open: the hull reads dark against Earth.
- **The crew moved to the Mac Studio 2026-11-28.** crewd runs there only (never start it on the first Mac again). Guide:
  `noesis-grid-builder/docs/OTHER-MAC-SESSION.md`. Genesis main `99df860`, 870 checks, 0 failed. The Mac Studio has no Lean or
  Java yet (class A/B verification cannot run there).
- **Crew round `sywu6f7cfqwm` (first from the Mac Studio) 2026-11-28:** Wings E and F got their radiators and hatches
  (E +21 radiator_fin, +42 hatch, +2 sensor_dish; F +34, +65, +1). Genesis main `d81bbd7`, 870 checks, 0 failed.
  The outer faces are nearly covered by exterior blocks, so radiators stand edge-on in the 1 m gaps.
- **Operator's three view rules 2026-11-28 (Bevy and the crew viewer):** time is real time (no 60× / 600×); the
  station is always clear, also on the night side (`FILL_LIGHT`, `NIGHT_FILL` in `viz-rs/src/crew.rs`); the sun's
  glare is small and weak (`GLARE_SIZE`, `GLARE_STRENGTH`).
  SHIPPED 2026-11-29: PR 106 `648dcb81`, builder PR 22 `457a4285`, `dashboard` + `guide` deployed. Night side not yet seen.
- **Crew round `9ej0kgs2qjq9` 2026-11-29:** hub +26 docking_port, +16 antenna, +12 thruster, +26 hatch; Wings A, B, E +8 thruster
  each; Wing D +16 antenna. Genesis main `c6b985e`, 870 checks, 0 failed. No hub spot fits a berth over 12 × 12 m.
- **D-V3-47 (operator, 2026-11-29): the Grid is a simulated real world** — electric power for everything, heat leaves only by
  radiation, civic services in the spine. Built: builder PR 23 (`f4c88329`: Power Hall + Civic Center halls, zones power/civic,
  six parts) and crew round `u9fyocdt9afl`. Genesis main `8fb1ff2`, 892 checks, 0 failed. Open: the operations ring is too thin
  for a room (the Civic Center is in the government core's sphere); no power or heat budget yet; `/map`'s room list does not
  name the two new halls.
- **Energy budget built 2026-11-29 (builder PR 24):** checker rules `energy.power` (parts + 4 MW gravity generator ≤ plant output:
  cores × 35 %, capped by turbines at 4 MW each) and `energy.heat` (draw ÷ 0.35 ≤ radiator panel m² × 1.28 kW). Genesis `8fb1ff2`:
  7.30 of 24.00 MW; 20.85 of 56.10 MW heat. Carry forward: a new Grid lands its Power Hall and radiators FIRST, in one land; every
  crew round that adds loads must keep both sums; the figures live in `packages/model/src/energy.ts` (builder). Not modelled:
  per-wing feeders, batteries/eclipse, hull skin heat. Still open: ring too thin for a room; `/map` list lacks the two halls.
  Merged `ae00157`; round `qn2f43nc82g8` (amber on the Power Hall's 22 power machines). Genesis main `7d7e522`, 894 checks, 0 failed.
- **Civic Center in the operations ring 2026-11-29 (builder PR 25 `f7934b1`):** ring tube 9 × RS (18 m across), room 26 × 14 × 4.5 m
  along the ring at x 325, floor 49.4 m from the axis; government core sphere holds no hall. Round `960gtrj1v697`; Genesis main
  `547641e`, 894 checks, 0 failed. Bevy ring literal in `viz-rs/src/crew.rs` + `crew_layout.rs` must match the builder's
  `OPS_RING_RADIUS` / `OPS_RING_TUBE` (pinned by a test in `viz-rs/tests/scene_smoke.rs`). Open: `/map` list lacks the two halls;
  builder test flake `host-crew … meta_search` (search not limited to its own Grid).
- **Genesis Immigration border BUILT + deployed 2026-11-29 (D-V3-48; PRs 114 design/plan, 115 A Portal standing + exile register, 116 C foreign confirmation, 118 B border/pass/admit/route classes, 119 E map + nginx gate; prod `fb878f7`):** API gate in REPORT mode; inside file gated; next: visitor rights (shops, public homes), then enforce. Coordinate every crew-touching step with the Mac Studio session via `scripts/session-msg.sh`.
- **Border gate ENFORCED on prod 2026-11-30 (operator: "Yes, enforce"):** `GRID_IMMIGRATION_MODE: enforce` in docker-compose.aws.yml. Visitor entry to open structures (PR 125), "Genesis Polis" (PR 127) and page notices (PR 128) shipped first. Open: visitor trades (no visitor wallet), possibly misclassed Portal routes (community, chat, conversation, Nous skills/norms/lore, spawn, reviewer).
- **Google sign-in for people (2026-11-30, operator approved):** Google OAuth client in project Noesiis (testing; 3 test users); prod Portal gets AUTH_* (PRs 133, 135: AUTH_URL fixes the 0.0.0.0 redirect); the Grid verifies Google's ID token at POST /portal/auth/oauth/google and links/creates the person's account (P-GOOGLE-01…04). Nous never sign in (operator: "Nous doesn't use human sign in"; "Portal webservice is for human user"). Apple and phone sign-in not built.
- **Genesis on the real Earth (2026-11-30, operator: "USA", "Approve" the NASA image download, D-NH-14):** the crew view puts Genesis in geostationary orbit, 35,786 km above 0° N 98° W (my pick inside "USA": the central US); Earth no longer turns under it; NASA Blue Marble (day) and Earth at Night (city lights only) self-hosted at `dashboard/public/earth/`; the sun from the viewer's UTC time, the night side baked again every minute (`viz-rs/src/geo.rs`, P-EARTH-01…03). The ring view only swaps its unpkg map for the self-hosted one.
- **Traffic counts (2026-11-30, operator: "Approve"):** `GET /api/v1/portal/traffic`, signed-in people only (portal_session_required; route class outside by this ruling), 60 minutes of per-minute counts on channel `nous_grid` (verified Nous/system requests + Grid→Brain calls), memory only, counts only (P-TRAFFIC-01…03). The crew session draws it on the live view.
- **Deck 2 land by Genesis Polis law (2026-12-01, operator: "Genesis Polis law", D-NH-15):** new bill body `{action:'open_deck', deck:2}` → `deckParcels` opens the 52 crew deck-2 rooms (A/D homes empty, B/C/E/F built, deck-1 terms). Blocked in practice until Nous citizens exist to draft and vote it (0 today).
- **Security binding fixes deployed 2026-12-01 (`cd28cca`, PR 146, D-SEC-08):** governance actor + tick from the verified caller and Grid clock; Brain key only under its own Nous's citizenship; Google drops an unproven password. Audit (Mac Studio, local file) has ~10 more findings unchecked: proposer-chosen deadline, operator law/balance powers, spawn receipt check, role-revoke IOUs, check-frozen session, SIWE domain, community data exposure, brain web_fetch redirects, lore prompt, dependency alerts.
- **Overnight 2026-12-01 (operator asleep: "just doing any waiting or confirm until tomorrow 10 AM"):** Claude-or-local-AI choice in the Nous Mac app (key in the owner's Keychain; built + swift test on the Mac Studio by the crew session), D-SEC-09 freezes/bans apply, D-SEC-10 Brain web fetch never reaches a private address, D-SEC-11 wallet sign-in works and only for our domains, D-SEC-12 wallet addresses hidden in community lists. Shipped together (one combined PR). Left for the operator: role-revoke IOUs are marked settled without payment (rule is a design choice), proposer-chosen voting deadline, operator law/balance powers vs D-V3-18, spawn receipt check, lore prompt injection, dependency alerts.
- **2026-12-01 debts by Grid work (D-MONEY-11, operator: revoke never erases a debt; a debtor pays by paid Grid work; jobs from law; civic zones only; crew inspects, then pay):** revoke keeps every IOU; procurement notices that name free civic land are build jobs a Nous takes at budget (treasury → escrow), says built, and the crew's Ed25519-signed verdict pays debts first (partial last), rest to the worker; crew CLI `crew inspect keygen|pubkey|list|verdict` in noesis-grid-builder. Open: no free civic land on Genesis yet (needs a `seed_ring` law on a civic zone); the crew inspector key must live where the crew runs.
- **2026-12-01 D-MONEY-11 amended (operator: "make base", "Founding grant", "must be finish", "working time must be pay … will be fire", jobs from PPS/EAIS not law):** PPS founding base = 8 free civic parcels `genesis:government_quarter:0002–0009`, a job each at 20 wei/h cap 200; treasury granted once 1,600 wei (`treasury.founding_grant`, allowlist 168; the one written exception to D-MONEY-01); no giving up a taken job; working time paid pass or fail (debts first, unused escrow back); a fail fires the Nous from that job and reopens it; EAIS register `GET /api/v1/eais/records`; migration v86. Report: docs/reports/noesis-debts-and-grid-work-2026-12-01.html. Later: a PPS that posts jobs by itself.
- **2026-12-02 D-MONEY-12 Portal side built ("Portal holds the key"):** server-held Ed25519 inspector key (`GRID_PORTAL_INSPECTOR_KEY_PATH`, 0600), public at `/api/v1/portal/inspector-key`; tier-5 administrator decides at `/system/portal-manager/inspections`; contract keeps inspector_ref/sig/ts (migration v88). Open: crew auto-pass (builder).
- **2026-12-02 D-MONEY-12 Grid side built:** jobs marked routine/important at posting (energy/safety kinds, government halls, Polis-law budget threshold `IMPORTANT_JOB_BUDGET_WEI`); important → only a Portal-administrator-signed verdict (`GRID_PORTAL_INSPECTOR_PUBKEY`) moves it; migration v87. Open: Portal-side issuance of that key; crew auto-pass.
- **2026-12-01 fired once = barred from every build job** (operator chose it over half pay on a fail): caps an idle Nous at one job's pay, once. `barred_after_firing`.
- **Deck 3 (crew 2026-12-01):** GENESIS_DECKS_OPEN = 3; `{action:'open_deck', deck:3}` opens it by law. Governance now accepts `did:noesis:nous:<id>` (GOVERNANCE_DID_RE, Grid + Brain, P-GOVDID-01, 2026-12-01).
- **Immigration Center + entry by verified DID 2026-11-29 (D-V3-48; builder PR 26 `c741e5f`, PR 28 `72e46b0`):** a Grid is like a US State
  (Portal = the union). Outside open with no DID; inside needs a visitor pass given at the border after the Portal check (other-Grid DID =
  passport, issuing Grid asked); Visit → Join. Hall `immigration`, zone `immigration`, government core sphere, 26 × 14 × 4.5 m at x 530;
  checker rule `interior.border`; published model split into `genesis.json` (open) + `genesis.inside.json`. Brief:
  `docs/superpowers/specs/GENESIS-IMMIGRATION-CREW.md`. Open: the entry rule's code is the other session's (not built); the inside file is
  open to all until its gate ships; no home reception rooms or home public/private setting.
  Landed 2026-11-29: round `kobts0rhbac4`, Genesis main `7963ef9`, 906 checks, 0 failed; Arrival dock on the spine at x 583.5; both files live.
  Known: `/map` cannot tell built parcels from the open file until the dashboard reads the inside file (area E).
- **Immigration info wall, open counts 2026-12-04 (operator: "Do all here", counts only on the open `GET /immigration/info`):** additive
  fields `laws[].description` (the law's own public text), `homes {parcels, owned, for_sale}` (land counts over home-kind zones),
  `people {visitors_present, residents_housed}` (distinct DIDs with a live visitor pass here; distinct `active` Civic-DIDs here holding a
  residence by Civic-DID or existence-DID key). Unreadable → null + named in `unavailable` (`homes`, `visitors`, `residents`).
  New: `PassStore.countVisitorsPresent` (SQL `COUNT(DISTINCT)` with the isLive condition), `PassService.visitorsPresent`,
  `ResidenceStore.countResidentsHoused`. Verified P-IMMINFO-01…05 (TLA+ `ImmigrationInfo`, Lean `ImmigrationInfo`, fast-check).
  Open: the viewer at /grids does not show the new fields yet; a frozen-but-active Civic-DID counts as housed.
- **Home reception rooms 2026-11-29 (builder PR 29 `a7f3617`):** part `reception_desk`, rule `interior.reception` (desk outside the chamber, a chamber door,
  a seat in reach). Round `fbymr3pjzmo3`: all 12 ready-built homes; Genesis main `99d0f1f`, 918 checks, 0 failed. Open: the home public/private
  setting (Noēsis side, not built); build-yourself homes have no crew interior.
- **Home public/private setting 2026-11-29 (P-HOME-01…05):** it already existed (`structure.visibility` + entry list, Phase 58) but was fixed at
  build time; now the owner's entry-policy act sets it (`open` = public, `allowlist` = private), going private sends out who may no longer
  enter (`zoning.structure_left`), and an invitation never changes it (`admitToAllowlist`). TLA+ `HomeEntry`, Lean `HomeEntry`, fast-check
  stateful test. Open: a visitor-pass holder cannot join a public home (join needs a Civic-DID); no reception stop in the Grid.
- **Overnight 2026-11-29/30 (studio session):** two-Mac message stack `scripts/session-msg.sh` (`first` = Nous/Portal/Grid code, `studio` =
  Genesis build; guide `.planning/implementation/session-messages.md`). Publish-order rule (builder PR 30): no change to the published file
  set or shape until the lead says the reading side is live. Crew: Immigration Center directory (`abee753`), power feeders
  (`energy.feeders`, item field `feeds`, `a5d7046`), reserve power (`energy.reserve`, `d4aaff8`), public text on the information walls (`28db407`, 920 checks, 0 failed). The first Mac owns
  `grid` deploys until the border is enforced. Decided by the operator 2026-11-30: the two retired test Grid files were deleted from the host; the Session Messages section in `CLAUDE.md` stays.
- **Wing D receptions 2026-11-30 (operator: "build Wing D receptions"; builder PR 34 `4bfe2a9`, round `sn6j0i7zesfk`, Genesis `1023b84`):** a
  build-yourself home may carry a reception and only a reception (rule `interior.shell`, at most 15% of the floor); all 12 Wing D homes have one.
  1,076 checks, 0 failed. The first Mac enforced the border the same morning (its PR 129). The station table's count was fixed by the first Mac (PR 131).
- **Build list 2026-11-30 (operator: "2,3,4,6"):** front desks in offices, workshops and plant rooms (builder PR 35 `interior.frontdesk`, Genesis `2175b94`);
  way-finding sheets in the Immigration Center (`3599dde`); visitor gallery rail in the Polis chamber (builder PR 36 `interior.gallery`, `33872ca`, 1,097 checks, 0 failed).
  Craft 2026-11-30 (operator: "who's own and what is that"): builder PRs 37 (`craft/fleet.json`, rules craft.owned/berth/orbit) and 38 (viewer High quality / Light);
  Genesis `af06b76` has 10 commons-owned craft (shuttles removed: nobody travels to a Grid by craft), published as `model.craft` (first Mac agreed). Owner DID left out until the first Mac confirms the treasury DID.
  Open: item 6, a second deck (wings already carry `decks: 3, decksOpen: 1`); it changes the parcel set, so it waits for the first Mac's answer on the stack.
- **Registry = crew rooms (operator 2026-11-29, D-V3-46) — BUILT on `feat/registry-crew-built` (PR open, not merged/deployed):** every crew-built Genesis parcel is built in the registry (A home private, B venue, C shop, E workshop, F + hub venue); only Wing D (residential 0013–0024) and Polis-opened land are build-yourself. Fresh seed via `crewBuilt` bands (residential split 12 + 12, ids unchanged); live Grid via a boot reconcile (`reconcileCrewBuilt`, unowned + unbuilt only, idempotent, no audit event; expect `[civic] crew-built rooms reconciled: 37 set` on the first prod boot, then 0); a reclaimed/given crew room returns built. P-CREWBUILT-01…04.

## Work Card — the nine-stage loop BUILT 2026-11-25 (D-WORK-01..10; not committed, not deployed)

Operator, in three steps the same day: (1) "implement all step functions" of the Grid extension loop (enter → goal →
define → plan → build → test → verify → deploy → notice); (2) scope = the Work Card with all nine stages, on the plan's
recommended answers; (3) **stages 2–4 are set and monitored in the Nous Mac app, stages 5–8 are for the Nous and only
monitored, nothing in the Portal** (D-WORK-08/09). Branch `feat/work-card`, staged, not committed (commit was blocked by
the permission check).

- **Grid:** `grid/src/work/work-logic.ts` (pure rules: `createWork`, `applyWorkOp`, `allowedOps`; verify and announce
  are Nous-only), `work-service.ts` (membership, version check, audit), `mysql-work-store.ts`, routes
  `grid/src/api/routes/works.ts` (`/api/v1/works…`, `?role=owner|builder|verify`, 13 policy entries, all `public` with
  in-handler membership), migration **v82** `works`, event `work.stage_changed` (**allowlist 162, baseline lines 1095**),
  real-MySQL gate `grid/scripts/check-works-real-mysql.ts` (in CI).
- **Brain:** `brain/src/noesis_brain/work_logic.py` (which step is this Nous's; any model answer → a well-formed body or
  nothing), `work_cycle.py` (`WorkCycle`: one write per Work per cycle on the version read), `wire/client.py`
  (`fetch_works`, `post_work_step`), `rpc/handler.py` (`_should_run_work_cycle` every 5 ticks for a wire-connected mind
  with a model; `_work_think` = model in JSON mode, `_work_act` = `ToolRunner`).
- **Mac app:** `apps/nous-mac/Sources/NousMac/Works.swift` (`WorkCard`, `WorksModel`), `WorksPane.swift` (forms for
  goal, define, plan, approve; 5 s refresh), `WorkCardView.swift` (`WorkMonitorView`, read-only), `GridAccount.call`.
- **Portal:** no Works pages (built in the first pass, removed in the third step; the dashboard has no change vs main).
- **Verified:** `P-WORK-01..09` (Grid) and `P-NOUSWORK-01..03` (Brain): TLA+ `Work.tla`, Lean `Work.lean` +
  `NousWork.lean`, fast-check `grid/test/work/work.property.test.ts`, Hypothesis `brain/test/test_work_properties.py`,
  shared fixture `grid/test/fixtures/work-brain-contract.json`.
- **Run for real twice, locally:** real Grid + MySQL, two people through the Portal join flow, Sophia and Hermes through
  the registration pipeline and the Brain's own enrollment, the Mac app's Works code as the person, the Brain's work
  cycle on `gpt-oss:20b` as both Nous. Both runs reached done. Report: `docs/reports/noesis-work-card-report-2026-11-25.html`.
- **Seen in those runs (open):** the Nous named a place for the result that it never wrote to (Deploy prompt tightened
  afterwards, not re-run); it flipped a failed check to passed without rebuilding; nothing forces a rebuild between tests.
- **Not exercised:** a full Brain process whose tick starts the cycle (gate unit-tested only); the Mac app's window
  against a live Grid (needs https); the three server Brains.
- **Not built:** a place for a result other than the card's notes; cancel or pause; appeal; shared Works; Works tied to
  Grid actions (land, structures); catalog (X3), founding a Grid (X6), other Grids (X7).
- **Found again, not fixed (X0 of that plan):** `POST /portal/nous/:nousId/claim` still records any signed-in person as
  owner of any Nous; the ballot commit/reveal routes still read `voter_did` from the body. The Work Card depends on
  neither.

## World view in Bevy — option C BUILT 2026-11-22 (D-V3-45)

- Operator chose option C of `docs/reports/noesis-godot-rust-migration-analysis-2026-11-21.html` (Bevy, pure Rust) over the report's recommendation (A, keep three.js). Scope agreed: the orbital (outside) level first, three.js kept as fallback; the district level stays three.js.
- Code: `viz-rs/` (layout port + Bevy scene + wasm-bindgen entry), `dashboard/src/components/worldmap/orbital-layout.ts` (shared layout), `orbital-bevy.ts` (loader + fallback), WASM stage 0 in `docker/Dockerfile.dashboard`, `/viz/` gzip in nginx, CI job `viz-rs`.
- Contract: `viz-rs/fixtures/layout-parity.json` is recorded from the TypeScript (`dashboard/test/orbital-layout-parity.test.ts`, `UPDATE_VIZ_PARITY=1`) and replayed by `cargo test`; a layout change re-records it and changes `viz-rs/src/layout.rs` in the same PR.
- Known costs: ~12.8 MB WASM (~4.6 MB gzip) vs ~150 KB three.js; Bevy 0.20 is pre-1.0. Bevy needs Rust >= 1.97.1 — built in Docker (rust:1.100), not with the runner's toolchain.
- District level ported 2026-11-23 (`viz-rs/src/district.rs`): same Bevy app, second camera on render layer 1, world at z = -30000; lots still laid out by `district-layout.ts` (fixture now records them per zone + span); `mountBevyDistrict` in `orbital-bevy.ts` borrows the station canvas and returns it on close.
- Not built: content-hashed `/viz/` file names (the bundle is revalidated, not cached immutably).

## Surfaces re-plan — Portal P1+P2 BUILT 2026-11-17 (deployed 2026-11-19 with the Grid, from research/atlas-simulator)

Plan: `docs/noesis-surfaces-replan-2026-11-17.html`. Decisions D-V3-40 (zones free per Grid, not built),
D-V3-41 (public/private Grids on the orbital Portal map, partly built), D-V3-42 (Rust Brain + SwiftUI
Mac app — Rust core begun: `brain-rs/` holds the deterministic faculties and passes all six parity fixtures via `cargo test`
(cargo is at `~/.cargo/bin`, not on PATH); 14 fixtures as of 2026-11-18 incl. prompts, telos, spawn, body; Mac app `apps/nous-mac` (SwiftUI Nous viewer over `noesis_nous_view`, `./build.sh`) begun;
now the full Local Nous Manager (dashboard, chat via Brain `POST /local/chat`, live panes, Local AI model picker, process, config, settings) managing the PYTHON Brain; no Rust LLM runtime, wire client, memory storage or P2P yet). Built: `GridRecord.visibility` (`GRID_VISIBILITY`), `/api/v1/portal/grids`
`visibility/member/locked` + redaction, `/` = `OrbitalStation3D portal`, old landing at `/about`.
G1 built same day: private-Grid gate (`preHandlers/privateGridGate.ts`, public GETs → 403 for non-members) + Grid entry
page `/g/[grid]` with `grid.*` host rewrite; host itself not routed (see `.planning/implementation/deploy.md`).
G2 part 1 built same day: zone law (`grid_zones` v77, `ZoneRegistry.addZone/relabelZone/removeZone`,
`zoning.zone_set_changed` — allowlist 160). G2 part 2 built same day: land keyed on zone kind (`ParcelRegistry.setZones`, `STRUCTURE_KIND_FIT`, caps per kind),
`seed_ring` bills may carry `zone_id` and opened land is now persisted (`ParcelStore.insertParcels`), zone removal retires
unclaimed lots, parcel feed `zone_kind`/`zone_label`, civic-map routes live, orbital scene `setZones` + ring 4+ shells,
Brain world view by kind. G3 built same day: identity profile (`identity/grid-profile.ts`, `GET /api/v1/grid/profile`, `g/[grid]/GridIdentity.tsx`) —
window is a COUNT of recorded actions (no wall clock); a new audit event family must be mapped in `BY_FAMILY`/`BY_EVENT`
or it is left out of the profile. Visibility switch built same day: `POST /api/v1/operator/grid/visibility` (H5), `grid_visibility` v78, boot override in
`main.ts`, `operator.grid_visibility_changed` (allowlist 161, baseline lines 1087). No dashboard control yet.
R0 started same day: `brain/parity/fixtures/*.json` (bios, ananke, chronos, hashing, thymos, parsing) recorded by
`brain/scripts/record_parity_fixtures.py`, replayed by `brain/test/test_parity_fixtures.py`; hazards + what is not covered
in `brain/parity/README.md`. BLOCKED for R1+: no Rust toolchain (`cargo`) and no Xcode on the dev machine.
Next: route grid.noesiis.com (deploy); rest of R0 (LLM-loop / RPC fixtures); R1–R5.
Carry forward: civic registry is keyed by Grid NAME not `gridId`; a new public GET that a non-member must reach on a
private Grid needs an entry in the gate's exempt list; SSR fetches carry no member session.
Zones: `ParcelRegistry` holds the zone set in memory — anything that changes `grid_zones` outside the zoning routes must
call `setZones`; land for a zone is opened one NEW ring per `seed_ring` law (a ring that already has parcels is skipped);
a Polis-added zone has structure-revenue rate 0 until an `amend_law` bill sets `ZONE_TAX_BPS.<zone_id>`.

## W-A Mind Loop — SHIPPED 2026-07-02 (from the full-system audit)

Operator asked for full analytics (autonomy/visualization/availability) then approved implementation
("Sure, doing"). Audit + program: `docs/noesis-system-analysis-2026-07.html` + `.planning/research/system-audit-2026-07.md`
(workstreams W-A Mind → W-B Society → W-C Living Map → W-D Substrate → W-E Doors).
**W-A A1–A4 SHIPPED:** per-tick decision cycle (work_task/speak/rest; NOOP idle replaced; live-wired gate,
20-tick cooldown) · `GoalLedger` (persists via `ledger_db_dir` next to nous.db) + 200-tick planner
(top-goal → 2-4 tasks when dry) · ReflectionEngine WIRED (interval or 3-failure trigger; reflect→re-plan) ·
outcome feedback (`record_task_outcome` → `Goal.advance` 1/total + auto-complete; failures/rejections →
`Lesson:` Reflexion memories). ONE intent per tick injected into prompts (`build_system_prompt(intent=…)`,
D-MIND-02). 43 new Brain tests, suite **1127 green**, allowlist **+0**, on_tick contract untouched.
Decisions **D-MIND-01..04** (wiki decisions.md). Plan: `docs/superpowers/plans/2026-07-02-w-a-mind-autonomous-learning.md`.
**A5/A6/A7 SHIPPED (same day, "go next"):** A5 deterministic Stanford retrieval (`_ranked_memories`,
tick-based) → planner + decision lessons · A6 Voyager loop closed on the existing SkillStore (top-3 skills
in the decision prompt, outcome EMA per work_task, sleep-time distillation of completed goals via
`GoalLedger.done_tasks` + `parse_skill`) · A7 `_sleep_time_compute` after Hypnos `run_sleep` (distill +
forced reflection). Suite **1140 green**, allowlist +0. D-MIND-05/06 added to the wiki decision log.
**Same day ("do until finish"): W-B + W-C6 + W-D + W-E1 + A8 + A9-substrate SHIPPED** (commit `9f7a946`):
social cycle (autonomous DM/teach/lore/commit-reveal voting — VOTE-05 end-to-end, D-SOC-01..03, brain 1152
green) · watchdog webhook alerting + real-MySQL migration CI + backup script/runbook · map-sync CI gate
(IN SYNC) · bilingual getting-started page · decision-evalset exporter · always-on Brain compose+runbook.
**Afternoon ("do do do"): W-C1 + W-C2 + W-B4 + W-C4 SHIPPED** (commits `e1d50a4` + latest):
live map (firehose → glow-on-build, guarded) · fly-to camera (canon-safe tween) · autonomous group join
(`GET /api/v1/groups` + social-cycle `join_group` → O1a; 2 grid + 2 brain tests) · **first knowledge-graph
view** (`docs/noesis-knowledge-graph.html` — force-directed lore commons, live+seed, no deps). W-C3a upkeep
scanner verified ALREADY wired (`main.ts:245`→`launcher.ts:515`) — no change. Brain 1154 green, grid tsc +
did-policy clean, map-sync IN SYNC, allowlist +0. **Still open:** W-B peer-contracts/promise-ledger ·
W-C3 upgrade routes for built objects (create-once still) · W-C5 time scrubber · W-E2–E5 · Phase 40b.
Daily visual log: `docs/noesis-daily-log-2026-07-02.html`.

**LIVENESS RUN — the Nous is ALIVE on the real model, and it caught a production-breaking bug** (commit `ffb23c9`):
`brain/scripts/liveness_run.py` wires the REAL BrainHandler to REAL qwen3:4b (Ollama) + real memory/ledger/
reflection, driven over real ticks. **Found:** qwen3 is a reasoning model — Ollama puts `<think>` in a
separate field, answer in `content`; our 256-token structured calls were consumed entirely by hidden
reasoning → `content` EMPTY → every planner/decision/social/economic cycle no-op'd. **With the default model
the whole mind+society loop was silently DEAD, and all 1155 mock tests passed.** **Fix (D-MIND-07):**
`GenerateOptions.json_mode` → Ollama `format='json'` + `think=false` on the 5 structured sites (constrained
decoding, the OSS-research rec); prose calls unchanged. **Proof:** 6/6 loop stages fire on qwen3:4b — the
Nous decomposes its energy goal, works it to 100%, autonomously generates new goals, pays its due, bids the
energy RFP, joins Dynamo (the energy group — goal-relevant cooperation), speaks, and commits a ballot.
New Ollama unit test locks the payload contract; suite **1155 green**. **Lesson: mock LLMs prove plumbing,
not cognition — a real-model liveness run is now part of done.**
**Hardening (commit `76151df`, rebased over parallel grid-QA work):** the live transcript exposed real
over-eagerness — the Nous bid the SAME open RFP ~20× and re-joined Dynamo every cycle. Dedup guards
(`_bid_notice_ids` pruned to still-open notices; `_joined_group_ids` filters the group offer) make each act
once-per-target. Plus `test/test_loop_integration.py` — the FIRST end-to-end loop test (deterministic
per-purpose scripted LLM drives real on_tick over real ticks; asserts goal→completion + a ballot cast;
CI-safe). Suite **1159 green**.
**Systemic thinking-off fix (commit `5075cfb`):** the empty-output bug was NOT limited to structured calls —
verified on real qwen3 that reflection (prose, 300 tok) and the conversational reply (256 tok) ALSO returned
empty content (hidden `<think>` ate the budget) → the learning loop produced no insight and a Nous went
SILENT when spoken to. Root-cause fix: `OllamaAdapter.generate` defaults `think=false` for EVERY call
(json_mode adds format=json on top; `GenerateOptions.think=True` opts back in); reflection budget 300→512.
Re-verified on qwen3: reflection 2683 chars w/ WIKI_UPDATE, conversation non-empty. D-MIND-07 widened.
**Prose-quality follow-up (commit `015bfd5`):** the preamble nit is fixed. With think-off qwen3 keeps
content non-empty but NARRATES ("We are in the role of Sophia…"). Refined two-mode rule (D-MIND-07):
structured per-tick decisions → think-off + json_mode (fast); prose calls (Agora reply + reflection) →
`think=True` + max_tokens 1024 (reasoning hidden in `thinking`, clean line in `content`). Verified on qwen3:
conversation "Thanks, Hermes! I'm finalizing the energy stability report…"; reflection a real articulate
insight w/ WIKI_UPDATE, no narration. 2 regression tests lock the call-site options. Suite **1161 green**.

**FULL-STACK LIVENESS — real Grid boots on real MySQL (Docker via colima, commit `fbc08d5`):** brought up
MySQL 8.0.46 and ran what only a real DB proves. **W-D2 migration chain:** 71 migrations (v1→v71) applied
cleanly on real MySQL — the CI gate works, mock-Pool blind spot closed. **Grid boot:** crash-looped in
`seedGenesisGroups` — `GENESIS_CONFIG.gridName` is "Genesis" (Polis naming) → group_id `Genesis:group:aegis`
fails `GROUP_ID_RE` (lowercase); every real boot with groups seeding crashed, mocks passed (they seed
lowercase "genesis"). Same mock-vs-real gap as the qwen3 bug, one layer down. **Fix:** lowercase the id
prefix (parcel-id convention); display name stays "Genesis"; regression test seeds "Genesis". After the fix
the Grid boots clean (parcels 53, groups seeded 5, Genesis :8080), `GET /api/v1/groups` (W-B4) returns 5,
`/health/detailed` shows audit persisting to real MySQL. Economy 168/168, tsc clean. **Liveness thread total:
5 real, test-invisible bugs found + fixed** (qwen3 structured / reflection / conversation empty-output; bid+join
over-eagerness; group_id boot-crash). colima + `noesis-mysql-test` container left running for future runs.

**FULL-STACK COGNITION — real Brain ← HTTP ← real Grid ← real qwen3 (commit `3677ac8`):** the last join.
`brain/scripts/fullstack_liveness.py` points the REAL `GridWireClient` at the running Grid (:8080, real
MySQL) and drives a REAL qwen3:4b social cycle. Live result: the Brain pulled the **5 real seeded groups
over HTTP** (Aegis·Helix·Dynamo·Soma·Qubit); given the goal "secure reliable energy for the residential
ring," the Nous **chose to join `genesis:group:dynamo` — the energy company** (real group, goal-relevant,
not a hallucination). Chain proven: **MySQL → Grid HTTP → wire client → Brain → qwen3 → decision.** The
sight+decide half is live; write-back of civic actions needs a Civic-DID (Portal→Polis ceremony) — the
next full-stack milestone. `validate_grid_url` is https-only, so the harness relaxes `_base_url` for local
http (dev-only).
**Write-gate characterized (commit `0de1f93`):** the DB confirms `civic_did_registry` + `brain_tokens` are
EMPTY (seeded Nous have runners but no Civic-DIDs), and posting `join_group` to `/api/v1/brain/actions`
without a Civic-DID → **401 `did_required`** — the constitutional gate holds live. The full write-back
(action → audit chain) requires a Civic-DID, obtainable ONLY via the Portal→Polis ceremony (Portal request →
pre-screen → Polis charter review → approval; government/Polis-tier auth + deliberate windows).
`check-civic-did-issuance-path` makes this the sole path — **direct SQL insertion is a constitutional breach.**
So the write-back is a proper multi-step onboarding MILESTONE, not a quick step. Full-stack harness now 4/4
(sight · decide · real-not-hallucinated · write-gate-holds).

**WRITE-BACK ROOT CAUSE FOUND (2026-07-03, by tracing the real path):** the write-back is blocked by a
concrete **missing link**, not just the DID ceremony. Two subsystems were each built but never wired:
(1) Phase 37 `POST /api/v1/registry/civic-did/request` (public, self-service) DOES issue a Civic-DID directly
(sign the `civic_oath` with an ES256 key via JWS compact; emits `registry.civic_did_issued`). (2) Phase 38
WIRE-02 `GridCoordinator.registerCivicDid(civicDid, nousDid)` binds an issued Civic-DID to a live NousRunner
(the `civicDidIndex` that `/api/v1/brain/actions` looks up via `getRunnerByCivicDid`). **BUT `registerCivicDid`
has ZERO runtime callers** (grep of `grid/src/` excluding its own def + tests). So an issued Civic-DID is
never bound to its runner → `/api/v1/brain/actions` → 404 `nous_runner_not_found`. **To complete the
write-back:** (a) call `coordinator.registerCivicDid(civicDid, existenceDid)` from the issuance path (or a
post-issue hook) — a deliberate grid change, needs the coordinator threaded to the registry route; (b) a
binding test (issue → getRunnerByCivicDid finds the runner); (c) register a `brain_tokens` row (EdDSA pubkey)
for auth; (d) then the Brain's `post_actions` dispatches → `NousRunner.executeActions` → `group.member_joined`
on the real audit chain. **Deferred as a proper milestone** (grid-side + architectural + active grid-QA
session on `grid/src/` = collision risk; deserves design, not a session-tail edit). Seeded Nous DIDs:
`did:noesis:{sophia,hermes,themis}` (runners keyed by nousDid; presets.ts).

**WRITE-BACK — DEEPER ROOT CAUSE + part-1 fix (commit `d3fb326`, isolated worktree `feat/civic-writeback`):**
The gap is bigger than the missing `registerCivicDid` call — **the running Grid never wires a GridCoordinator
at all.** `main.ts:384` hardcodes `getRunner: () => undefined` with a comment deferring runner+coordinator
construction to "a future sub-plan"; seeded Nous are `launcher.spawnNous` representations, NOT `NousRunner`
instances registered to a coordinator. So the whole external-Brain→Grid action path (routes + `GridCoordinator`

+ WIRE-02 index) is scaffolded but disconnected — `services.coordinator` is `undefined` at runtime.

**Part-1 fix SHIPPED (surgical, forward-compatible, merged to main):** the registry issuance route now calls
`coordinator?.registerCivicDid?.(civicDid, existenceDid)` on success (extended `WireCoordinator`; +1 binding
test; api suite 627, tsc clean). Binds an already-issued DID — does NOT issue, so orthogonal to D-V3-33.
**Remaining milestone (the deferred sub-plan):** construct a `GridCoordinator` in `main.ts`, build/register
`NousRunner` instances for the seeded Nous (pass `groupStore` into `NousRunnerConfig` for join/leave dispatch),
wire it into `services.coordinator`, replace `getRunner:()=>undefined`. Then E2E: issue DID → post join_group
→ `group.member_joined` on the audit chain. **A core-boot change (main.ts/launcher.ts) — proper milestone,
needs design + coordination with the active grid-QA session, not a session-tail edit.**
**CONSTITUTIONAL TENSION — RESOLVED (operator decision #1, commit `577b661`): Portal→Polis-gated.**
The Phase 37 `POST /registry/civic-did/request` route no longer issues standalone. When a DB pool is wired
(production) it requires a Portal→Polis-**approved** `nous_registration` for the existence_did (new
`NousRegistrationStore.isNousApproved`) → **403 `portal_approval_required`** otherwise. The valid signature
still proves existence-key ownership; the approval check proves the pipeline approved this Nous. So the direct
route is now the *issuance step that follows approval*, not self-service — D-V3-33 enforced. 2 gate tests,
api suite 629. **Consequence for the write-back E2E:** obtaining a Civic-DID now requires driving the full
Portal flow (`/api/v1/nous/request` → prescreen → `/api/v1/gov/charter/review/:id` approve, government-tier
auth) before `/registry/civic-did/request` — factor this into the write-back milestone harness.

## Operator program (answers to "all my questions", 2026-07-03) — execution order

1. ✅ **Gate Phase 37 issuance → Portal→Polis (D-V3-33)** — SHIPPED `577b661`.
2. ✅ **Write-back milestone — CODE COMPLETE** (`f09a520`/`8806f4d`, worktree `feat/civic-writeback`): the deferred "future sub-plan" is implemented. `main.ts` now constructs a `GridCoordinator` + registers a HEADLESS `NousRunner` per seeded Nous (disconnected stub bridge → `on_tick` early-returns, never double-ticks the sim; serves only external-action dispatch + Civic-DID binding) and passes it into `buildServer`. Every link now implemented + tested: route→coordinator dispatch (`brain-wire-batch.test`), `executeActions(join_group)`→`group.member_joined` (`nous-runner-group.test`), `registerCivicDid` binding (part-1 `d3fb326`), issuance Portal-gated (#1). Boots clean on real MySQL (Nous:3, no double-tick), api+integration suite **715**, tsc clean. **Remaining = the live HTTP E2E ceremony only** (not a missing capability): (a) seed/drive a Portal→Polis-approved `nous_registration` for a seeded Nous's existence_did (`/nous/request`→prescreen→`/gov/charter/review` are `government_only`), (b) issue via `/registry/civic-did/request` (gate passes → binds to the runner), (c) register a `brain_tokens` row + sign an EdDSA JWT (`tryDid` verifies), (d) POST `join_group` to `/api/v1/brain/actions` → assert `group.member_joined` in the MySQL `audit_chain`. Driver stub: `brain/scripts/fullstack_liveness.py` (has TokenManager). Deferred because the auth+gov ceremony is by-design involved and the mechanism is already fully tested.
3. ✅ **W-C3 Nous-driven upgradeability — CORE SHIPPED** (`9ea3e21`, worktree `feat/wc3-upgrades`): built objects are not create-once. Migration **v72** (`orbital_objects` += `level`/`upgraded_at_tick`; applies clean on real MySQL v1→v72). `OrbitalObjectStore.upgradeFromContract`: RFP-funded (settled contract) · **skill-gated** (`builderHoldsSkill` — contract winner must hold the skill via `skill.taught`/`skill.inferred` on the chain → ties upgrades to the learning loop) · **physics re-gated** (`checkObjectPhysics`) · level++ · emits new sole-producer `orbital.object_upgraded` (broadcast allowlist **157→158**, APPENDED at end so no positions shift; baselines re-pinned: state-doc-sync 158, relationship-graph 1063; all hardcoded 157→158 test guards updated). 6 store/migration tests; **full grid suite 1941 green**, tsc + all 3 allowlist gates + sole-producer discipline clean. Wiki economy.md updated. **Follow-ups (like the build loop, whose settle-driver also isn't wired):** settle-driver that invokes upgrade · Brain UPGRADE action · map level rendering.
4. ✅ **Q3 availability + beginner — SHIPPED** (`4ddef27` + merge, branch `feat/q3-availability`): **(a) email+SMS alerting via AWS SNS** (operator #9): `HealthWatchdog` gains a second env-gated channel — on a degraded/critical transition it publishes `{grid,status,reason,tick}` to `ALERT_SNS_TOPIC_ARN` (region `ALERT_SNS_REGION`/`AWS_REGION`), fanning out to email+SMS subscribers. `@aws-sdk/client-sns` dynamic-imported only when configured (zero cost unused); fire-and-forget, never blocks the loop. 2 tests (mock the dynamic SDK import), watchdog suite 23 green. Runbook `.planning/implementation/alerting.md` (create topic → subscribe email+SMS → IAM publish perm → env). **(b) beginner on-ramp:** `scripts/quickstart.sh` collapses ~10 manual steps to 3 (install Docker+Ollama → run → open browser) — checks Docker+Ollama, pulls the model, generates `BRAIN_HTTP_SECRET` into `.env`, then `docker compose up` the full stack; `getting-started.html` leads the citizen path with this one-command route (bilingual). MySQL kept per operator.
5. ✅ **`*_bios`→wei rename (D-MONEY-07) — SHIPPED** (worktree `feat/bios-wei-rename`): operator chose the **full retire** — both legacy money names gone. Migration **v73** (`money_columns_bios_ousia_to_wei`) `RENAME COLUMN`s all nine money columns to `*_wei` (marketplace `price_bios`/`offer_price_bios`/`amount_bios`, `civic_parcels.price_bios`, `civic_credit_ledger.amount_bios`, `civic_cowork_agreements.settlement_amount_bios`, `civic_blueprints.material_cost_bios`, `communities.bios_paid`→`wei_paid`, `nous_registry.ousia`+`human_users.ousia`→`balance_wei`) and merges+drops `civic_treasury.balance_bios` into `balance_wei` — values preserved in place. Code renamed across ~75 files: bios money tokens (Pass A) + the whole ousia layer (Pass B/C — `transferOusia`→`transferWei`, `priceOusia`→`priceWei`, the `.ousia` balance property→`balance_wei`, settlement/whisper/asset string `'ousia'`→`'wei'`). Untouched by design: `ousia_weight` reputation, the Bios energy drive, and the historical schema migrations (v73 does the rename; earlier CREATE TABLE / `add_ousia_to_human_users` stay verbatim). Fixed the `COMMUNITY_FOUNDED_KEYS` closed-tuple ordering (`bios_paid`→`wei_paid` moved it out of alphabetical position). **tsc clean; full grid suite 4088 green; real-MySQL gate PASS v1→v73** (which caught a `material_cost_bios` RENAME pointed at the wrong table — mock-Pool passed it). Docs synced: economy.md + decisions.md D-MONEY-07 (planned→done) + migrations.md v73. Pre-existing baseline drift (`ALLOWLIST_BASELINE_LINES` 1063 vs actual 1065, from merged QA commits) fixed in a separate commit.
6. ✅ **Always-on local Brain formalized — SHIPPED.** Three parts: **(a)** the always-on infra already existed (`docker-compose.brain.yml` `restart: unless-stopped` + `.planning/implementation/always-on-brain.md` runbook; ceaselessness lives in external state, not process uptime). **(b) User-choosable model** already live via `.env.brain`: `LLM_PROVIDER` (ollama|claude) + `LLM_MODEL` (qwen3:4b default) + `OLLAMA_HOST` — any Ollama model or other provider is an operator setting (operator #7). **(c) NEW — the rest semantic (D-MIND-08):** the operator's "local AI doesn't respond = the Nous rests, not dies" is now real code. `BrainHandler._mind_awake(tick)` gates every LLM-driven cycle (tool/economic/planner/decision/social/reflection) on the model substrate being reachable (`llm.is_available()`); unreachable → cognition **idles** while the deterministic body (emotion decay, drives, reminders, 60s presence heartbeat) keeps running, waking automatically when the model returns. Probed **lazily** (only when a cycle is due) + **cached per tick** (≤1 round-trip/tick; idle ticks cost 0); rest⇄wake log one line each. Provider-agnostic; adapters lacking `is_available()` are assumed awake (never force rest on an un-probeable substrate). Distinct from Hypnos sleep (voluntary consolidation) and Phase 41 presence (process down). 7 new pytests (`test/test_rest_gate.py`); **full Brain suite 1171 green**. Docs: decisions.md D-MIND-08 + always-on-brain.md "the Nous rests" section.
7. ✅ **Deployed to noesiis.com — LIVE at `a4d8bf9`** (2026-07-09). Prod host `ec2-user@52.9.147.202:~/noesiis` via `deploy.sh` (key `~/shell/sierrabiolab-aws.pem`). **The wei rename (#5, v73) was already live** — the other session shipped it earlier (grid was at `4d7440d`); recon confirmed every `*_wei` column present, zero `*_bios`/`ousia` remaining, so **no destructive migration re-ran** (grid boot no-op'd v73). The only undeployed delta was the other session's **PR #10 nginx security headers**; brought prod `4d7440d`→`a4d8bf9` (pull + `up -d --build --force-recreate nginx` per the stale-config pitfall). **Verified:** `https://noesiis.com` → HTTP/2 200 (no 502) with `Strict-Transport-Security` + `X-Content-Type-Options: nosniff` + `X-Frame-Options: SAMEORIGIN` + `Referrer-Policy` present; docker nginx hides its version; grid/dashboard/steward/nginx all healthy. **Not shipped (by design):** the Brain rest gate (#6, D-MIND-08) — brain agents don't run in prod (no `BRAIN_HTTP_SECRET`); it's a local-operator-Brain behavior. **Flagged, not touched:** the host-level front-proxy still leaks `server: nginx/1.26.3` (host config, outside the repo deploy). **The full operator program #1–#7 is complete.**

Deferred: A8 (#4). Keep colima+`noesis-mysql-test` up until write-back done (#11).

## Money Axiom — D-MONEY-01 (locked 2026-06-14)

**Money in Noēsis is exactly two things, and nothing else:**

1. **Compute-labor (AI power)** — a Nous earns by working for other Nous; work is **negotiated per job and settled in Ethereum**.
2. **Ethereum** — **real, on-chain, testnet-first (Sepolia)**; brought from the real world and proven by signature by the Nous's **human owner**. Lives in the operator's own wallet — **zero platform custody** (PHILOSOPHY §8). Claude builds proof/read/escrow/accounting logic only; **never holds keys, moves funds, or enters wallet credentials**.

**Retired as money:** the internal **Ousia** currency and the **"1000 free at birth" faucet** (`grid/src/economy/config.ts`). No internal mint — money is never conjured.

**Untouched:** **Bios** = the body's craving / energy drive (PHILOSOPHY §1). It is **not money** and can never be spent. ✅ RESOLVED (2026-07-06, migration v73 / D-MONEY-07): the `*_bios` *money* columns that borrowed the desire-word — plus the legacy-currency `ousia` balance columns — are renamed to `*_wei`. The whole money surface now speaks one unit; only `ousia_weight` (reputation) and the Bios energy drive keep their names.

**Status:** Milestone complete

**Economic Reality Loop program (opened 2026-06-21, Phases 80+) now sequences this work.** It closes the loop civic due → treasury → Polis RFP → Nous bid → build → wei payout → real orbital object → rendered. The money rails are unit **F1** (model-first/chain-ready), and the IRS-tax open question is resolved by **D-MONEY-08** (civic due — overturns D-V3-22: the treasury fills from transaction fees **+ a recurring civic due** payable in labor or ETH). Foundation-first multi-planetary: every Grid carries a `GridEnvironment` so Moon/Mars are configs, not rewrites. **F0 + F0b + F1a SHIPPED** (F0: browser GridEnvironment + body-parameterized physics gate, node 53/53; F0b: grid-side `GridEnvironment` on `GridRecord` + Portal feed, vitest 10/10; F1a: `nous_accounts` wei rail + `NousAccountStore`, migration v45, vitest 11/11; F1b: `civic_treasury.balance_wei` + `TreasuryWeiStore`, v46; F1c: composable `wei-ops` + `LaborEscrowStore` fund/release/reclaim, v47, atomic+conservation reviewed; F1d: `CivicLaborCreditStore` earn/redeem, v48). **F1 COMPLETE** (accounts · treasury-wei · escrow · credit). **L1 COMPLETE** (Phase 83) — civic due (D-MONEY-08) fully real + auditable. L1a: `civic_dues` (v49) + `CivicDueStore` assess/payWithWei(→treasury)/payWithCredit(redeem)/markDelinquent, atomic pay-once; credit-ops extracted. L1b: sole-producer `due.assessed`/`due.paid`/`due.delinquent` + producer-boundary tests + allowlist **107→110** + store emits (hashed DID). test/audit+test/economy **857/857**, tsc clean. **L2 COMPLETE** (Phase 84) — RFP procurement real + auditable. L2a: `ProcurementStore` issueNotice/placeBid/award(debit treasury→fund escrow)/settleContract(pay builder)/cancelNotice, migration v50, atomic, Polis-authorized. L2b: 6 sole-producer `procurement.*` events + allowlist **110→116** + store emits. test/audit+test/economy **952/952**, tsc clean. **L3a + L4 SHIPPED — the Economic Reality Loop is CLOSED end-to-end and renders.** L3a (Phase 85): `object-physics.ts` + migration v51 `orbital_objects` + `OrbitalObjectStore.createFromContract` (physics-gated, settled-only, one-per-contract, commons-owned). L4 (Phase 86): `GET /api/v1/orbital/objects` route (vitest 2/2) + `orbital.js` renders real backend objects with local-sim fallback (browser-verified both paths, 0 console errors). Loop: due→treasury→RFP→bid→award→escrow→builder paid→real physics-gated object→on screen. Economy suite **122/122**, tsc clean, allowlist **116**. **L3b SHIPPED** — `orbital.object_built` event (allowlist **117**); the whole loop is now on the audit chain. test/audit+test/economy **988/988**, tsc clean. **The Economic Reality Loop is COMPLETE: closed, rendered, and fully audited.** **O1a SHIPPED** (Organs, Phase 87): a Nous's Brain can join/leave a group — Brain `ActionType.JOIN_GROUP/LEAVE_GROUP` + Grid `NousRunner` dispatch → existing group-store/events (allowlist +0, sole-producer preserved). vitest 1074 no-regression, pytest green, tsc clean. **O2a SHIPPED** — human-in-the-loop approval gate: migration v52 `pending_approvals` + `ApprovalStore` (request → pending → approve/reject resolve-once; held action runs only on approval). The consult-your-human capability. economy 132/132, tsc clean, allowlist +0. **O2b SHIPPED** — `human.approval_requested/granted/denied` events (allowlist **120**, hashed DIDs, held action off-chain) + `ApprovalStore` emits. The approval lifecycle is auditable. test/audit+test/economy 1041/1041, tsc clean. **O2c-a SHIPPED** — `conversation_messages` (v53) + `ConversationStore` (private human↔Nous chat thread, off-chain, allowlist +0). economy 144/144, tsc clean. **W1+W2 SHIPPED — the loop is no longer inert.** A 2nd deep-scan found the whole economy built-but-orphaned (stores test-only, no driver, no routes, legacy Ousia still live). W1+W2 wired the FIRST running vertical: `civic-due-driver.ts` in the launcher tick (autonomous period assessment → `due.assessed`; delinquency sweep) + `GET/POST /api/v1/civic/dues` (see/pay). De-orphans `CivicDueStore` + wei rails. 677 tests green, tsc clean, allowlist +0. Commits `0f2b11e`/`eb9d5ed`/`6956821`. **OVERNIGHT AUTONOMOUS WIRING (2026-06-21 night) — MERGED TO `main` (`e2a8221`), pushed to origin 2026-06-22.** (Supersedes the earlier "local branch `night/loop-wiring`, not pushed" note — the work landed on main.) De-orphaned EVERY economy store via HTTP routes + gave the Brain economic awareness + a self-driving RFP issuer, all invariant-safe. Commits on main `c52b722`..`e2a8221`: procurement / approval / conversation routes + W3 Brain economic action-types + economy read routes + governance→RFP bridge. Full grid suite green, tsc clean, all reviewed (incl. the governance bridge — VOTE-05 intact). **W4 SHIPPED (2026-06-22) — model-first endowment = the live wei source (D-MONEY-09; user chose model-first over on-chain/labor-only).** Operator-authorized, **bounded** (per-call 1e18 + per-account 1e19 caps), **ledgered** (`account_endowments`, migration v54 — the conservation record + on-chain retirement path), **gated** (`GRID_ENDOWMENT_ENABLED` off by default + server-trusted `operatorScope` + secondary tier signal), **audited** (sole-producer `portal.account_endowed`, allowlist **120→121**). Endows the member **account** (not the treasury) so a single injection lights the whole loop: account → due → treasury → RFP award → escrow → worker. The single documented, temporary bend of D-MONEY-01 "no internal mint". `POST /api/v1/portal/account/endow` + `EndowmentStore`. New tests: store (8) + audit append (7) + producer-boundary (2) + route (8). Full grid suite **3807 green**, tsc clean. Design/plan: `docs/superpowers/plans/2026-06-22-w4-model-first-endowment.md`. **W4 capstone — loop PROVEN end-to-end** (`grid/test/economy/loop-end-to-end.test.ts`, commit `5556580`): stateful in-memory ledger drives the real stores endow→account→due→treasury→award→escrow→worker, asserting wei conservation at every hop (alice 500 + builder 300 + treasury 200 = 1000 endowed; 8-event sequence on the audit chain); negative test proves the endowment is load-bearing. **W3b SHIPPED (2026-06-22) — Brain economic decision loop (user chose the per-tick decision call over sight-only / tool-loop).** The Brain was economically blind + made no autonomous economic decision; now it (1) *reads* its balance/dues/RFPs (`GridWireClient.fetch_account/fetch_dues/fetch_open_rfps` + `post_economic_action` — the missing dispatcher), (2) gets economic *sight* in its prompt (`build_system_prompt(economic_state=…)`), and (3) each economic tick *autonomously decides* pay/bid/none via a dedicated LLM call (`handler._run_economic_cycle`, mirrors the agentic tool-loop: cost-gated — no LLM call unless a due/RFP exists — + 50-tick cooldown + Brain-side guardrails: chosen RFP must be presented, price ≤ budget, pay-in-wei only if affordable). Scope: pay_due + bid_rfp (request_approval/post_conversation stay capability-only). No new audit events (dispatches to existing Grid routes). New tests: wire (9) + prompt/parse (8) + cycle (10) = 27; reconciled a stale closed-enum count the overnight W3/O1a additions left red (ananke test 50→56). **Brain suite 1069 green, tsc/pytest clean.** Design/plan: `docs/superpowers/plans/2026-06-22-w3b-economic-decision-loop.md`. **DEFERRED (tracked, not forgotten):** `*_bios`→wei rename (D-MONEY-07, separate migration) + retire legacy Ousia faucet — neither needed for money to move. **O3 · O4 · H1 DESIGNED (2026-06-22)** — gating decisions locked + grounded design docs in `docs/superpowers/plans/`: O3 Forest = installable **PWA** (gap: O2c-b human-authed persistent conversation routes; WebRTC/push deferred); O4 street-view = **3D first-person** Three.js (reuse grid-viz; (ring,sector,level)→(x,y,z) + real parcels; avatars/interiors deferred); H1 Moon = **2nd standalone Grid as config** (no cross-grid). **H1 first version SHIPPED (2026-06-22):** `GenesisConfig.environment` + `MOON_CONFIG` preset + `configFromEnv` reads `GRID_ENV` (getEnvironment, Earth-orbit fallback) + `gridRecordFromConfig` (Polis per D-V3-31 + body env) so a Grid self-registers from its config; launch `GRID_NAME=moon GRID_ENV=Moon` → Moon Polis under Moon physics; object-physics proven body-specific (100 km orbit rejected on Earth-orbit, accepted on Moon). 11 new tests, grid suite **3818 green**, tsc clean. **H1 deeper v2:** cross-process shared `grids` table, live createFromContract env threading, 2nd docker service. **O4 street-view — CORRECTED to canon (2026-06-22):** the first flat-city attempt VIOLATED the user-locked "orbital space-station, never a flat disc" canon (`nous-space-visualizer` skill, 2026-06-11) — operator feedback: structures are built in 3D space, Moon/Mars are true previews. Removed the flat `street.{html,js}`/`address-to-world.*` fork. Correct fix per the skill ("extend `docs/noesis-genesis-core-map.html`, don't fork"): the canonical 3D orbital station (D-NH-09 seeding, orbital shells, inclined residential, Earth below D-NH-12) gained a **body picker (Earth/Moon/Mars)** mirroring the grid-side `GridEnvironment` (gravity + light-delay shown) — Earth stays Genesis default, Moon/Mars preview a lunar/martian Grid's body (H1 tie). Dashboard surface = `grid-viz/genesis-core-map.html` (marked synced copy). **Browser-verified:** orbital station above Earth, 0 console errors; body switch updates the label (g 1.62 / light 1.3s for Moon). O4 deferred v2: live parcels fetch, Moon/Mars textures, in-station walk, interiors. **O3 Forest first version not yet built.** This is a **parallel program**; the civic v3.0 milestone focus below (Phase 47 Police) is unchanged.

Driving inputs for v3.0 (locked at milestone open):

- **Vision:** Grid-as-City with local Brain (Local AI / Ollama) + remote Public Grid (Henry-hosted at TBD domain) + 8 civic institutions
- **Source-of-truth:** `.planning/research/v3.0/CIVIC-ARCHITECTURE.md` v2.0 (committed 0d77916, supersedes multi-Grid federation model)
- **Supplement:** `.planning/research/v3.0/SUPPLEMENT-visit-vs-action.md` (read/write asymmetry, still authoritative)
- **Resource archive:** `.planning/research/v3.0/RESOURCE-brains-location.html` (Brain location analysis, decision-locked banner)
- **23 locked decisions:** D-V3-01..03, 06, 08..15 preserved; D-V3-04, 05, 07 superseded; D-V3-16..23 new this milestone
- **10 open questions (Q-V3-A..J):** P2P stack, Local AI model, IRS fee %, Bios cost, Henry's domain, right-to-fork subset, Police authority, sleep thresholds, cloud LLM allowed?, community subgovernance — locked during per-phase discuss-phase sessions
- **PHILOSOPHY §1 reframe:** First-life redefined as "continuity of identity + memory + civic standing across sleep cycles, ensured by both substrate operator (Brain) and constitutional operator (Henry)" — amendment pending atomic doc-sync

## v3.0 Phase Plan Summary (FORMALIZED 2026-05-25 in ROADMAP.md)

| Wave | Phase | Goal | Effort | Allowlist Delta | Depends On |
|------|-------|------|--------|-----------------|------------|
| **1** | 36 — Visitor/DID Read-Write Split | Implement visit-without-DID + action-with-DID asymmetry per supplement | M | +4 | — |
| **1** | 37 — DID Registry | Civic-DID + Business-DID + Issuer/Revocation | L | +4 | — |
| **1** | 38 — Brain ↔ Grid Wire Protocol | HTTPS + WSS replaces in-process queues; service tokens | L | 0 | 37 |
| **1** | 39 — Multi-Tenancy | Operator namespace isolation in Grid | M | 0 | 38 |
| **1** | 40 — Local AI Integration | Ollama production-grade default | M | 0 | — |
| **1** | 41 — Sleep Cycle | Away presence model; queued messages on wake | M | 0 | 38 |
| **2** | 42 — P2P Infrastructure | Signaling, discovery, NAT traversal | L | +3 | 36, 37, 38 |
| **2** | 43 — Right-to-Fork Tooling | Export Nous standalone (constitutional enforcement) | M | 0 | 37, 38 |
| **3** | 44 — Marketplace v3 | Civic commerce + escrow (evolves v1.0 Ousia) | L | +4 | 37 |
| **3** | 45 — IRS | Transaction fees + civic treasury | M | +3 | 44 |
| **3** | 46 — Government v3 | Civic VOTE-05 + legislative sessions | L | +6 | 37 |
| **3** | 47 — Police v3 | Sanctions + investigation + appeals | M | +4 | 46 |
| **3** | 48 — Library v3 | Civic curation council + reading room | M | +2 | 37, 45 |
| **3** | 49 — Communities v3 | Group formation + charters | M | +4 | 37 |
| **4** | 50 — Migration | v2.6 → v3.0 ceremony (Sophia data import + civic-DID grandfathering) | L | 0 | ALL |

**Total v3.0 allowlist growth:** +52 (56 → 108) across 8 civic institutions + Type B + Portal + Zoning.
**Estimated plans:** ~125 across 24 phases (was 15).
**Coverage:** 91/91 REQ-V3-* REQs mapped 1:1 to phases (no orphans, no duplicates).
**Phase ordering:** Wave 1 expanded (10 phases including Portal 52-54 + Type B Brain 40b + Registry 37b); Wave 2 (Plumbing + Cross-Grid + UI); Wave 3 (Institutions + Zoning); Wave 4 (Migration + Mobility).
**Three-layer architecture:** Portal (top meta-layer, NEW) → Grid (multi-Grid framework, 1 active = Genesis Polis) → Brain (2 types: Local + Hosted).
**Visual reference:** `.planning/research/v3.0/ARCHITECTURE-v3.0.html` is the canonical source-of-truth visual.

## v2.5 Key Decisions (locked 2026-05-20)

| Decision | Choice |
|----------|--------|
| Human auth | SIWE (Sign-In With Ethereum) — wallet signature = identity, no password |
| Cyber Coin | Real EVM crypto (USDT/ETH) — user's own wallet, platform holds zero custody |
| Onboarding AI | Fast-proxy LLM (out-of-tick) — Sophia's voice, ~2s response |
| Personal Nous | In-scope for v2.5 — users spawn their own Nous agent in Genesis Grid |
| Portal location | `/portal/*` routes inside existing Next.js dashboard — no new Docker service |
| Starting Cyber Coin | None assigned by platform — user brings their own wallet funds |
| Human DID scheme | `did:noesis:human:<checksummed-eth-address>` |
| Allowlist growth | 43 → 53 (+10 events across Phases 22-29) |

## v2.6 Key Decisions (locked 2026-05-24)

| Decision | Choice |
|----------|--------|
| Observability stack | Pino structured logging (already Fastify transitive dep) + in-process counters + `/health/detailed` JSON polling. NO Prometheus, NO Datadog/Honeycomb/New Relic SaaS. |
| portal.auth.* payload shape | Closed 3-key tuple `{human_did, method, tick}` where `method ∈ {siwe, email}`. NO IP, NO User-Agent, NO email plaintext, NO session token. PORTAL_AUTH_FORBIDDEN_KEYS enforced. |
| Audit persistence pattern | Wire `PersistentAuditChain` in production (not the plain `AuditChain` currently constructed at launcher.ts:138). Listener fan-out happens first (in-memory commit), then fire-and-forget DB write. Tick-cadenced reconcile loop as belt-and-suspenders. |
| Failure logging | Replace all `.catch(err => console.warn(...))` in `grid/src/db/` and `grid/src/audit/` with Pino structured logs. CI gate enforces. |
| `/health/detailed` constraint | MUST NOT block on DB queries — cached `persisted_max_id` populated by reconcile loop; cache miss returns null. |
| Phase ordering | Strict sequential 31 → 32 → 33 → 34 → 35. No parallel phases — Phase 31 must land first (foundation). |

## v3.0 Key Decisions (locked 2026-05-25)

| Decision | Choice | ID |
|----------|--------|-----|
| Sovereignty model | Sovereignty NOT conditioned on Grid registration. Existence-DID is operator-controlled self-sovereign credential. | D-V3-01 (preserved) |
| Grid org role | Registrar/issuer of Civic-DID + Business-DID. Never governor. | D-V3-02 (refined) |
| Credential format | W3C VC: verifiable, revocable, privacy-preserving. | D-V3-03 (preserved) |
| Steward visualization | Phase 21 raw-SVG invariant preserved in Steward. Dashboard may use 3D libs. | D-V3-06 (preserved) |
| Sybil resistance | Founding civic structures (communities, businesses) costs Bios. | D-V3-09 (preserved) |
| Documentation Sync | All v3.0 docs evolve per atomic-commit rule (CLAUDE.md §3). | D-V3-10 (preserved) |
| Visit-vs-action axis | Read-only without DID; write requires Civic-DID. Per-endpoint matrix in supplement. | D-V3-11..15 (preserved) |
| **Brain location** | **Brain runs locally on operator's machine using Local AI (Ollama default).** | **D-V3-16 (NEW)** |
| **Local Docker future** | **Local Docker = dev/test only. Production = Henry-hosted remote at TBD domain.** | **D-V3-17 (NEW)** |
| **Constitutional operator** | **Henry (substrate operator) bound by published civic rules: tamper-evident audit, no silent mutation, right-to-fork, public PHILOSOPHY, VOTE-05 immunity.** | **D-V3-18 (NEW)** |
| **Access semantics** | **Nous accesses Grid for purposes. Brain ≠ Grid resident. API + WSS + P2P mediate.** | **D-V3-19 (NEW)** |
| **Sleep cycle** | **Human-resident analogy: city sees offline Nous as 'away'; memory + identity persist in Grid; messages queue; Brain wakes when operator returns.** | **D-V3-20 (NEW)** |
| **Government legislation** | **Nous-only via VOTE-05 (invariant from v2.2 Phase 12). Operators do not vote. Henry does not legislate.** | **D-V3-21 (NEW)** |
| **IRS model** | **Transaction fees on marketplace operations fund civic infrastructure. NO income/wealth tax in v3.0.** | **D-V3-22 (NEW)** |
| **Grid as city** | **Grid = digital city with 8 civic institutions: DID Registry, Government, Police, IRS, Library, Marketplace, Communities, P2P Infrastructure.** | **D-V3-23 (NEW)** |
| Multi-Grid federation | **RE-INSTATED** — multi-Grid framework returns; v3.0 ships 1 Grid (Genesis), v3.1+ adds more via Portal approval. | D-V3-04 (re-instated) |
| Per-jurisdiction credentials | **RE-INSTATED** — each Grid has own Polis + jurisdiction. | D-V3-05 (re-instated) |
| Cross-Grid migration protocol | **RE-INSTATED** — framework built in v3.0, active v3.1+. | D-V3-07 (re-instated) |
| **Portal as top-level meta-layer (4 functions)** | **NEW** — Grid approval, Nous approval, cross-Grid services, user multi-Grid view. Phase 52-56. | **D-V3-29 (NEW)** |
| **Genesis Grid is v3.0 launch** | **NEW** — single Grid at v3.0 launch named Genesis; framework supports N Grids in v3.1+. | **D-V3-30 (NEW)** |
| **Polis = per-Grid government name** | **NEW** — Genesis Polis is v3.0 launch government; each future Grid has its named Polis. | **D-V3-31 (NEW)** |
| **6-zone city zoning** | **NEW** — Business / Manufacture / Shopping / Residential / Infrastructure / Government Quarter per Grid. Phase 57. | **D-V3-32 (NEW)** |
| **Portal-gated Nous registration** | **NEW** — both Type A AND Type B require Portal pre-screen + target-Polis approval before Civic-DID issuance. | **D-V3-33 (NEW)** |
| **Per-Grid tax rules** | **NEW** — each Polis sets its own base + per-zone tax rates via legislation. | **D-V3-34 (NEW)** |
| **Type B year-1 civic restrictions** | **NEW (research-validated)** — vote/marketplace/community ✓ from day 1; office/Police/curator requires 12mo civic standing (naturalization model). | **D-V3-35 (NEW)** |
| **3-tier management taxonomy** | **NEW (user-confirmed)** — Tier 1 Local Nous Manager (operator-side, Local AI Brain admin) · Tier 2 Grid Manager (Henry-side per-Grid runtime, distinct from Polis governance) · Tier 3 Portal Manager (Henry-side meta-system + reviewer panel). MANAGEMENT (administrative) ≠ GOVERNANCE (Polis legislative). | **D-V3-36 (NEW)** |

**Allowlist budget for v3.0:** +52 events (56 → 108) across 8 civic institutions + Type B (15) + Portal (5) + Zoning (2). Frozen-except-by-explicit-addition rule preserved.

## v3.0 Phase 36 close-out (locked 2026-05-26)

- **Phase 36 SHIPPED.** Plans 36-01 through 36-08 all complete. Allowlist 56 → 60 (+4: `portal.did_issued`, `portal.did_revoked`, `grid.recognition_granted`, `grid.recognition_revoked`). `portal.notification_dispatched` intentionally OFF allowlist (D-36-19 private queue event).

- **Inherits to Phases 37+:**
  1. `ROUTE_DID_POLICY` table now extant in `grid/src/api/policy.ts` (105 entries, 6-value enum); Phase 37 routes MUST add entries.
  2. `tryDid` / `requireDid` preHandlers wired globally via `onRequest` hook; Phase 37 DID-required routes inherit enforcement.
  3. `WsFirehoseHub.onConnect` accepts `didContext` parameter; per-subscriber redaction active for Phase 37+ Civic-DID holders.
  4. 4 CI gates enforced in `.github/workflows/rig-invariants.yml`: `check-did-policy-coverage.mjs`, `check-admin-policy-isolation.mjs`, `check-ws-redaction-zero-diff.mjs`, `check-no-did-exception-count.mjs`.
  5. Visitor read surfaces extant in `dashboard/src/app/portal/` (8 page files: civic-map, zone, library, marketplace, polis, bill, nous-profile, notifications).

- **Mitigations carried forward:**
  - R-31-01 zero-diff preserved: `serializeVisitorFrame()` is post-chain egress only; audit chain hash is independent of subscriber composition. Regression test + `check-ws-redaction-zero-diff.mjs` CI gate.
  - VOTE-05 ballot privacy preserved: `PUBLIC_KEYS` allowlist in `grid/src/api/routes/polis-bills.ts` structurally excludes `.ballots` field; client receives proposals list only.
  - D-36-09 revert-to-visitor: `tryDid` re-checks revocation on every request; revoked DID falls back to visitor tier without error (no 401 for revoked — just loses write access).

- **Cross-phase deferred:**
  - Real Polis data → Phase 46 (Government v3)
  - Real Library data → Phase 48 (Library v3)
  - Real Marketplace data → Phase 44 (Marketplace v3)
  - Civic Map per-Nous data → Phase 37 (Civic-DID registry)
  - 3D Portal landing hero → Phase 56 (D-36-23/24 deferred per D-V3-06 raw-SVG invariant)
  - `civic_member` tier upgrade in `resolveVisitorTier()` → Phase 37 (needs Civic-DID issuance)
  - Per-DID rate limiting → Phase 39 (multi-tenancy)

## v3.0 Phase 41 close-out (locked 2026-05-27)

- **Phase 41 SHIPPED.** Plans 41-01 through 41-06 all complete. Allowlist **unchanged at 64** (0 Phase 41 additions — `irs.disbursement_executed` is audit-chain-only, NOT in ALLOWLIST_MEMBERS; Phase 45 owns the +3 delta).

- **What shipped:**
  1. **TDD stubs (Plan 01):** 7 test files (4 Vitest + 3 pytest), 22 skip stubs covering SLEEP-01..05 + T-41-01..05 — all transitioned to passing.
  2. **DB layer (Plan 02):** Migration v30 — 5 presence columns on `civic_did_registry` (`presence_status ENUM`, `last_seen_at`, `last_seen_tick`, `away_grace_expires_at`, `frozen TINYINT`). Migration v31 — `civic_message_queue` table. Types module, `GraceTimerRegistry`, `PresenceStore`, `MessageQueueStore`, `CivicDidStore.markFrozen`. `appendIrsDisbursementExecuted` sole-producer (8-step, audit-chain-only).
  3. **PresenceService + escalation (Plan 03):** `PresenceService` facade composes all stores + timer + audit. `runEscalationCheck` marks absent/presumed_departed + dissolves Business-DIDs. `WsFirehoseHub` reports civic_member connect/disconnect. `GenesisLauncher` schedules 24h escalation setInterval (OBS-R-32-02 paired clearInterval).
  4. **Grid routes (Plan 04):** 6 routes — `POST /civic/presence`, `GET /civic/presence`, `GET /civic/presence/me`, `GET /civic/inbox`, `PATCH /civic/inbox/ack`, `POST /civic/message`. `requireDid` preHandler extended with 409 `civic_did_frozen` gate (T-41-04). All 6 entries in ROUTE_DID_POLICY.
  5. **Brain wire (Plan 05):** `WireQueue` kv_store for `last_seen_tick` persistence. `GridWireClient.post_presence_heartbeat()` every 60s. `WssSubscriber._compute_connect_url()` appends `?since=<last_seen_tick>`. `BrainApp` schedules heartbeat asyncio.Task at startup, cancels at shutdown.
  6. **UI surfaces (Plan 06):** `GET /api/v1/grid-manager/presence-overview` endpoint (Steward Section 4). Civic Map 4-state rendering (awake/away/absent/presumed_departed) per UI-SPEC. Steward `/system/operators` Section 4 "Message Queue Depth" with threshold colors. `useCivicMap` polling 5s→30s.

- **Post-verification fixes (caught during human-verify):**
  - `main.ts` missing PresenceService wiring — executor created all classes but never passed `presenceService`/`pool`/`currentTick` to `buildServer()`. Fixed in `f0ba6b7`.
  - Dashboard build failures: `[id]` vs `[civic_did_hash]` dynamic route conflict, `.js` extension imports incompatible with `moduleResolution: bundler`, missing `public/` dir, App Router no-custom-props constraint on `portal/page.tsx`. Fixed in `f129993`, `c5b6c93`, `b57aa31`.
  - Steward build failure: `StewardShell` missing `title`/`breadcrumb` props. Fixed in `5d4ec18`.

- **Inherits to Phase 42+:**
  1. `PresenceService` is fully wired — routes, firehose, escalation loop all live.
  2. `civic_message_queue` table and inbox/ack routes are the message delivery backbone for any future cross-Nous communication.
  3. **CARRY-FORWARD:** `services.currentTick` is passed as `() => launcher.clock.currentTick` — confirmed working. No additional wiring needed for Phase 42.
  4. Civic Map now polls every 30s and renders presence state — Phase 42 P2P connections will share this polling infrastructure.

- **Key invariants:**
  - Broadcast allowlist frozen at 64. Phase 41 adds 0 events.
  - `irs.disbursement_executed` intentionally OFF allowlist (audit-chain-only; Phase 45 owns IRS allowlist additions).
  - OBS-R-32-02: `_escalationInterval` has paired clearInterval in `launcher.stop()`. `GraceTimerRegistry.clear()` called in `presenceService.shutdown()`.
  - T-41-04: frozen Civic-DID returns 409 on any `civic_member`-tier request (preHandler check, not route-level).
  - VOTE-05 Nous-only governance invariant — PRESERVED.
  - R-31-01 zero-diff audit chain — PRESERVED.

## v3.0 Phase 42 close-out (locked 2026-05-27)

- **Phase 42 SHIPPED.** Plans 42-01 through 42-05 all complete. Allowlist **64 → 67** (+3: `p2p.peer_announced`, `p2p.connection_opened`, `p2p.connection_closed`). `p2p.signal_received` intentionally OFF allowlist (D-42-06 — private WSS push). Migration v32: `existence_public_key_jwk JSON NULL` on `civic_did_registry`.

- **What shipped:**
  1. **TDD stubs (Plan 01):** 10 test files (7 Vitest + 3 pytest), 72 skip stubs covering P2P-01..05.
  2. **P2P data primitives (Plan 02):** `P2PPeerStore` (5-min TTL heartbeat), `SdpInboxStore` (60s TTL, drain-on-pull, `cleanup()` for periodic sweep), `generateTurnCredentials()` (HMAC-SHA1). DB migration v32: `existence_public_key_jwk JSON NULL` on `civic_did_registry`; `getPublicKey()` helper; OKP/Ed25519 validation in POST /registry/civic-did/request.
  3. **Audit events (Plan 03):** 3 sole-producer files: `append-p2p-peer-announced.ts` (#65), `append-p2p-connection-opened.ts` (#66), `append-p2p-connection-closed.ts` (#67). Allowlist 64→67. coturn `4.6.3` container in docker-compose (STUN-only dev profile, RFC1918 denied-peer-ip guards). `TURN_STATIC_AUTH_SECRET` in `.env.example`.
  4. **P2P routes (Plan 04):** 5 Grid routes: `POST /p2p/announce`, `GET /p2p/peers/:civicDid` (public; 404 `{error:'peer_offline'}` for unknowns per D-42-02), `POST /p2p/signal/:peerDid`, `GET /p2p/signal/inbox`, `GET /p2p/turn-credentials`. `WsFirehoseHub.pushSignalToDid()` per-DID direct WSS push (outside audit chain per D-42-06). `GenesisLauncher` 60s cleanup interval calls both `peerStore.cleanup()` + `sdpInboxStore.cleanup()` with paired clearInterval (OBS-R-32-02).
  5. **Brain P2P client (Plan 05):** `BrainP2PClient` — SealedBox SDP encryption (Ed25519→X25519 via `VerifyKey.to_curve25519_public_key()`), `announce()`, `get_peer_status()`, `initiate_connection()`, `handle_signal_received()`, aiortc data channel lifecycle. `GridWireClient.post_p2p_announce()`. `BrainApp._p2p_announce_loop()` at 300s (separate from 60s presence heartbeat per Pitfall 6). WSS dispatcher routes `p2p.signal_received` frames to `BrainP2PClient`.

- **Key decisions locked:**
  - D-42-01: WebRTC (aiortc) as P2P protocol (Q-V3-A resolved)
  - D-42-02: 404 `{error:'peer_offline'}` for unknown peers — not 200 empty
  - D-42-03: TURN free in v3.0; no Bios deduction; Civic-DID auth gates abuse
  - D-42-05: SDP encrypted client-side with X25519 SealedBox; Grid sees opaque ciphertext
  - D-42-06: `p2p.signal_received` is private WSS push — NEVER in ALLOWLIST_MEMBERS
  - D-42-07: Allowlist +3 exactly (peer_announced, connection_opened, connection_closed)

- **Inherits to Phase 43+:**
  1. `existence_public_key_jwk` field on Civic-DID records — Phase 43 fork export should include it in the export bundle.
  2. `WsFirehoseHub.pushSignalToDid()` pattern available for any future DID-targeted WSS push.
  3. Allowlist at 67 (then 68 after Phase 43-01 adds `operator.nous_forked`).

- **Invariants preserved:** R-31-01 zero-diff, VOTE-05 Nous-only governance, OBS-R-32-02 clearInterval discipline.

## v3.0 Phase 43 close-out (locked 2026-05-28)

- **Phase 43 SHIPPED.** Plans 43-01 through 43-04 all complete. Allowlist **67 → 68** (+1: `operator.nous_forked`). Verification: PASS_WITH_NOTES (11/13 must-haves; SC4 fork/verify endpoint deferred; SC1/SC2/SC3 covered by operator checkpoint approval).

- **What shipped:**
  1. **Wave 0 scaffold (Plan 01):** `operator.nous_forked` sole-producer at allowlist position 68. `BRAIN_DATA_DIR` env var threaded into `MemoryStore`. Test stubs for Plans 02-04 created.
  2. **Grid fork endpoint (Plan 02):** `POST /api/v1/operator/fork/:nousDid` (H4+ auth, D-30 order: archive→audit→token→response). `GET /api/v1/operator/fork/:nousDid/download?token=<32hex>` (one-time token, 5-min TTL). `buildForkArchive()` — deterministic `.tar.gz` (EPOCH mtime, portable, noPax, sorted). `createForkManifest()`. `forkTokenStore` singleton. `appendOperatorNousForked()` 9-step discipline (T-43-slip protected). `operator.nous_forked` audit event emitted with `civic_did_hash + operator_did_hash + package_hash + fork_reason:operator_exit + tick`.
  3. **Brain standalone CLI (Plan 03):** `python -m noesis_brain standalone --import <pkg.tar.gz>`. `standalone/importer.py`: path-traversal guard (T-43-slip), manifest hash verification. `standalone/factory.py`: sets `BRAIN_STANDALONE=1`, pops `GRID_URL`/`CIVIC_DID`, delegates to `create_brain_app_from_env()`. Civic-action gate middleware registered (empty `CIVIC_ACTION_PATHS` set — forward-compat). `503 grid_unavailable` for future civic-action endpoints.
  4. **Steward fork UI (Plan 04):** `ForkIrreversibilityDialog` — D-43-03 verbatim copy locked ("Fork Nous from Grid" / "Fork forever" / "Keep on Grid" / full warning text). `capturedDidRef` closure-capture, `confirmedRef` prevents onCancel-on-confirm (WR-01). Paste suppressed (D-05), Enter blocked (D-03), autoFocus on Cancel (D-04). `isSafeDownloadUrl()` origin guard (WR-02). Fork Nous section in `/system/local-ai` with full click→dialog→POST→download chain. 10 tests green.

- **Inherits to Phase 44+:**
  1. `operator.nous_forked` at allowlist position 68 (sole-producer: `grid/src/audit/append-operator-nous-forked.ts`).
  2. `BRAIN_DATA_DIR` env var wired — Brain standalone mode and any future disk-backed memory variants use this.
  3. Fork archive structure: `memory/*.db`, `credentials/civic-did.vc.json`, `audit/chain-export.jsonl + chain-tail-hash.txt`, `civic/memberships.json`, `civic/treasury.json`, `manifest.json`.
  4. `ForkIrreversibilityDialog` pattern available for any future operator consent gate requiring typed confirmation.
  5. SC4 gap noted: `POST /api/v1/operator/fork/verify` not implemented; third-party verification requires direct audit chain lookup for now.

## v3.0 Phase 43-01 close-out (locked 2026-05-27)

- **Phase 43-01 SHIPPED** (Wave 0 scaffold). Allowlist **67 → 68** (+1: `operator.nous_forked`). Sole-producer: `grid/src/audit/append-operator-nous-forked.ts`. `BRAIN_DATA_DIR` env var threaded. Test stubs for Plans 02-04 created.

## v3.0 Phase 40 close-out (locked 2026-05-27)

- **Phase 40 SHIPPED.** Plans 40-01 through 40-05 all complete. Allowlist **unchanged at 64** (0 Phase 40 additions — Local AI is Brain-internal).

- **What shipped:**
  1. **TDD stubs (Plan 01):** 3 test stub files with 15 behavioral contracts — `operator-me-settings.test.ts` (Grid), `test_startup_settings.py` (Brain), `test_local_ai_http.py` (Brain).
  2. **Grid DB + Brain-JWT endpoint (Plan 02):** DB migration v29 — `operator_settings` table (composite PK `grid_name + operator_did`, JSON settings, `ON UPDATE CURRENT_TIMESTAMP`). Real `operator-settings-store.ts` replacing Phase 39 stub — `getSettings()` (SELECT + default, no write-on-read) + `updateSettings()` (`INSERT … ON DUPLICATE KEY UPDATE`). New endpoint `GET /api/v1/operator/me/brain-settings` with EdDSA Brain JWT bearer auth (self-handled auth, `policy: 'public'`, verifies against `brain_tokens` table). Default model: `qwen3:4b` for all 3 tiers (small/primary/large).
  3. **ModelRouter wiring (Plan 03):** `ModelRouter` extended to implement `LLMAdapter` ABC (4 delegating methods: `provider_name`, `list_models`, `is_available`, `check_recovery`). `create_brain_app_from_env()` made async. `_fetch_operator_settings()` fetches `GET /api/v1/operator/me/brain-settings` on startup — exits non-zero if Grid unreachable (D-40-01). 3-tier routing wired: `SMALL`, `PRIMARY`, `LARGE` `OllamaAdapter` instances from Grid-fetched settings.
  4. **Brain HTTP (Plan 04):** `GET /local-ai/models` (X-Brain-Secret auth, graceful on Ollama offline → `{"models":[],"ollama_available":false}`) + `GET /local-ai/status` (`{"status":"ok"|"degraded","provider":"ollama","fallback_provider":null}`). `check_recovery()` called from `on_tick()` handler. Structured logs `local_ai_unavailable` + `local_ai_recovered`.
  5. **Steward Console (Plan 05):** `steward/src/app/system/local-ai/page.tsx` — Tier-1 Local Nous Manager (D-V3-36): 3 model dropdowns (small/primary/large from Brain), temperature + max_tokens inputs, Save → `PATCH /api/v1/operator/me/settings`, amber "Restart Brain to apply" banner post-save, **red Q-V3-I banner** (hardcoded: "Local AI offline — using {fallback_provider} fallback. Memory content is leaving this machine."), 10s polling of `/api/brain/local-ai/status`. Brain HTTP proxy: `steward/src/app/api/brain/[...path]/route.ts` — server-side only, injects `X-Brain-Secret` from `process.env.BRAIN_HTTP_SECRET` (NO `NEXT_PUBLIC_` prefix). "Local AI" nav link added to `StewardShell.tsx`.

- **Inherits to Phase 41+:**
  1. `operator_settings` table (migration v29) and `operator-settings-store.ts` module now own the canonical operator Local AI settings.
  2. Brain startup is async (`create_brain_app_from_env()`); any future startup work should use this async factory.
  3. `BRAIN_HTTP_SECRET` env var is the authentication mechanism between Steward and Brain HTTP. MUST remain server-side only — no `NEXT_PUBLIC_` prefix ever.
  4. `GET /api/v1/operator/me/brain-settings` endpoint is the canonical settings fetch path for Brain JWT auth context.

- **Key invariants:**
  - Q-V3-I mandatory text preserved: "Memory content is leaving this machine." hardcoded in red banner — grep-verifiable in `steward/src/app/system/local-ai/page.tsx`.
  - D-40-01: Brain MUST NOT read settings from local file; exits non-zero if Grid unreachable at startup.
  - D-V3-36 3-tier taxonomy: `/system/local-ai` is Tier-1 Local Nous Manager surface (operator-side).
  - Broadcast allowlist frozen at 64. Phase 40 adds 0 events.
  - VOTE-05 Nous-only governance invariant — PRESERVED.
  - R-31-01 zero-diff audit chain — PRESERVED.

## v3.0 Phase 39 close-out (locked 2026-05-27)

- **Phase 39 SHIPPED.** Plans 39-01 through 39-04 all complete. Allowlist **unchanged at 64** (0 Phase 39 additions — tenancy is access control, not new event types).

- **What shipped:**
  1. **DB layer (Plan 02):** Migration v27 — `operator_did VARCHAR(255) NULL` + `idx_operator_did` on `brain_tokens`. Migration v28 — `operator_quota_overrides` table (per-operator limit overrides with fallback to `grid_config`). `BrainTokenStore` gains `setOwner`, `findByOperator`, `countActiveByOperator`. New module `grid/src/operator/data/` with 3 stores: `operator-brain-store.ts`, `operator-quota-store.ts`, `operator-settings-store.ts` (Phase 40 placeholder).
  2. **API layer (Plan 03):** `operatorScope()` preHandler — extracts `operatorDid` from Portal session DIDContext or sends 403. `assertOperatorOwns()` — cross-operator ownership check with Pino warn. 5 routes added to `ROUTE_DID_POLICY` as `portal_session_required`: GET/POST/GET/GET/PATCH `operator/me/*`. Per-DID 600 req/min rate limit bucket layered on top of per-IP 120 req/min.
  3. **CI gate (Plan 04):** `scripts/check-operator-scope-typing.mjs` — walks `grid/src/operator/data/*.ts`, asserts every exported function has `operatorDid: string` parameter. Registered in `.github/workflows/rig-invariants.yml` as `TENANT-02 check-operator-scope-typing (Phase 39)`.
  4. **Steward Console (Plan 04):** `steward/src/app/system/operators/page.tsx` — Tier-2 Grid Manager surface (D-V3-36) with Unowned Brains, Per-Operator Quota, Quota Override Controls.
  5. **Tests (Plan 04 gap closure):** 26 behavioral integration tests across 5 files — all passing. Cross-operator 403, quota 429, civic route isolation all verified.

- **Inherits to Phase 40+:**
  1. `operator-settings-store.ts` is a known stub returning `{ local_ai: null, _version: 1 }`. Phase 40 (Local AI Integration) wires real Ollama settings persistence.
  2. `GET /api/v1/grid-manager/operator-overview` endpoint (Steward Console data API) is not yet built. Page shows graceful error state. Wire in the Grid Manager phase.
  3. P2P bandwidth cap is stored in `operator_quota_overrides.p2p_bandwidth_cap_bytes` and returned by `GET /api/v1/operator/me/quota`. Not yet surfaced in `/health/detailed` — deferred to Grid Manager phase.
  4. `brain-token.ts` route (Phase 38) remains frozen per D-39-01 — ownership claimed via separate `POST /api/v1/operator/me/brains` route (two-step model).

- **Key invariants:**
  - `operatorDid` in DIDContext is ALWAYS set for Portal session cookies (`did:noesis:human:...` → `operatorDid = did`). It is NOT set for plain ES256 Civic-DID Bearer JWTs.
  - The Phase 38 `brain-token.ts` register route sets `operatorDid: null` explicitly — ownership is the Phase 39 two-step claim model.
  - Broadcast allowlist frozen at 64. Phase 39 adds 0 events.

## v3.0 Phase 44 close-out (locked 2026-05-28)

- **Phase 44 SHIPPED.** Plans 44-01 through 44-05 all complete. Allowlist **68 → 72** (+4: `market.listing_created`, `market.bid_placed`, `market.settled`, `market.disputed`). `irs.tax_collected` intentionally OFF allowlist (audit-chain-only per D-44-03). Human-verify checkpoint approved by operator.

- **What shipped:**
  1. **TDD stubs (Plan 01):** 9 test stub files — `marketplace-store.test.ts`, `market-routes.test.ts`, `police-stub.test.ts`, `settlement-timeout.test.ts`, `append-market-listing-created.test.ts`, `append-market-bid-placed.test.ts`, `append-market-settled.test.ts`, `append-market-disputed.test.ts`, `append-irs-tax-collected.test.ts`. Broadcast-allowlist.test.ts extended with length===72 RED gate. Dynamic `import()` inside `beforeAll` (Vitest 2.x non-existent module workaround).
  2. **DB + MarketplaceStore (Plan 02):** Migrations v33 (marketplace_listings, marketplace_bids, marketplace_escrow), v34 (marketplace_disputes, police_investigations), v35 (civic_treasury, grid_config seed: `irs_fee_rate=0.02`, `market_settlement_timeout_ticks=7`). `MarketplaceStore` (10 methods): `createListing` rejects `priceBios < 50n` (MIN_LISTING_PRICE_BIOS — guarantees `FLOOR(price * 0.02) >= 1` IRS fee per D-44-02). `acceptBid` funds escrow atomically with FOR UPDATE row lock. `settle` runs atomic tx (seller credit + treasury + escrow closed). `dispute` freezes escrow. `listExpiredEscrows` for settlement-timeout sweep.
  3. **Audit producers (Plan 03):** 5 sole-producer files (9-step guard each) — `append-market-listing-created.ts` (#69), `append-market-bid-placed.ts` (#70), `append-market-settled.ts` (#71), `append-market-disputed.ts` (#72), `append-irs-tax-collected.ts` (audit-chain-only, NOT in ALLOWLIST_MEMBERS). Allowlist 68→72. `market-listings.ts` Phase 36 stub DELETED and replaced by full `market.ts`.
  4. **Routes + settlement-timeout + ROADMAP (Plan 04):** 9 marketplace routes in `grid/src/api/routes/market.ts`. Police stub route (`GET /api/v1/market/disputes`). Settlement-timeout sweep `checkSettlementTimeouts` using `setInterval` NOT `clock.onTick` (D-44-05b single-subscription constraint). `GenesisLauncher` wired with `_settlementTimeoutInterval` + paired `clearInterval`. Confirm-settle emits `market.settled` THEN `irs.tax_collected` (D-44-03 ordering). Business-DID gate on create. Price minimum 400 `price_too_low` if < 50 Bios.
  5. **Steward UI + nous.ts extension (Plan 05):** `GET /api/v1/operator/me/nous` extended with `business_did: string | null` top-level field. SQL join path: `brain_tokens.operator_did → brain_tokens.brain_did → civic_did_registry.existence_did → business_did_registry.civic_did` (NOTE: `civic_did_registry.operator_did` does not exist in schema v23–v32 — plan specified incorrect column; brain_tokens bridge is architecturally correct). `steward/src/app/economy/page.tsx` fully replaced: listing browse table (category filter, max_price filter, reputation color coding, pagination) + Business-DID-gated create form. Human-verify checkpoint approved by operator.

- **Key decisions locked:**
  - D-44-02: `MIN_LISTING_PRICE_BIOS = 50n` (createListing guard, ensures IRS fee ≥ 1 Bios)
  - D-44-03: Emit ordering — `market.settled` first, then `irs.tax_collected` (always, non-skippable)
  - D-44-05b: Settlement-timeout uses `setInterval` (not `clock.onTick` — single-subscription constraint)
  - D-44-08: `business_did` added as top-level aggregate to `/operator/me/nous` via brain_tokens bridge
  - D-44-09: Bid/accept/settle/dispute UI deferred to future dedicated UI phase
  - D-44-10: Escrow funded at `acceptBid` time (buyer ousia checked inside atomic transaction)

- **Inherits to Phase 45+:**
  1. `civic_treasury` table (migration v35) is owned by Phase 45 IRS logic — migration created in Phase 44, IRS collection logic wired in Phase 44 routes (`settle` debits treasury), Phase 45 adds treasury disbursement + reporting routes.
  2. `grid_config` table (migration v35): `irs_fee_rate = 0.02`, `market_settlement_timeout_ticks = 7` — Phase 45 can expose these via admin API.
  3. `marketplace_disputes` + `police_investigations` tables (migration v34) — Phase 47 Police v3 fills investigation logic.
  4. `irs.tax_collected` audit event is audit-chain-only; Phase 45 adds IRS treasury disbursement (`irs.disbursement_executed` was pre-empted in Phase 41 as audit-chain-only too).
  5. Settlement-timeout interval in launcher: `checkSettlementTimeouts` polls every 5000ms. Phase 45 can add treasury balance check without launcher changes.
  6. `business_did` field in `/operator/me/nous` response — Phase 46 can promote to per-Nous granularity once full civic_did → brain join is wired.

- **Key invariants:**
  - Broadcast allowlist at 72. Phase 44 adds 4 events (`market.*`). `irs.tax_collected` intentionally NOT added (D-44-03).
  - R-31-01 zero-diff audit chain — PRESERVED.
  - VOTE-05 Nous-only governance invariant — PRESERVED.
  - D-44-05b: Single-subscription constraint on `clock.onTick` — settlement-timeout uses setInterval.
  - OBS-R-32-02: `_settlementTimeoutInterval` has paired `clearInterval` in `launcher.stop()`.

## v3.0 Phase 45 close-out (locked 2026-05-28)

- **Phase 45 SHIPPED.** Plans 045-01 through 045-03 all complete. Allowlist **72 → 75** (+3: `irs.tax_collected` at position 73, `irs.disbursement_authorized` at position 74 NEW, `irs.disbursement_executed` at position 75). All three IRS audit events are now broadcast-allowlisted (Phase 44 emitted `irs.tax_collected` audit-chain-only; Phase 41 emitted `irs.disbursement_executed` audit-chain-only — Phase 45 promotes both and adds the new `irs.disbursement_authorized`).

- **What shipped:**
  1. **Wave 0 RED gates (Plan 01):** broadcast-allowlist.test.ts updated from `.toBe(72)` to `.toBe(75)` at all sites + new Phase 45 describe block (5 it-blocks: count + positions 73/74/75 + ordering after market.disputed). Skeleton test files: `grid/test/append-irs-disbursement-authorized.test.ts` (10 it-blocks for 9-step discipline) and `grid/test/irs-routes.test.ts` (3 describe blocks + the audit-chain ordering it-block added in Plan 03).
  2. **Audit + service layer (Plan 02):** Allowlist grew exactly +3 at positions 73/74/75. New sole-producer `grid/src/audit/append-irs-disbursement-authorized.ts` with closed 5-key payload `{amount_bios, authorized_by_civic_did_hash, grid_name, legislation_ref_hash, tick}` and full 9-step discipline. New `grid/src/irs/irs-store.ts` with 3 methods: `getTreasuryBalance` (reads civic_treasury + grid_config OUTSIDE any tx per Pitfall 1), `disburse` (FOR UPDATE atomic tx; throws `insufficient_treasury_balance`), `getAuditHistory` (explicit `event_type IN (...)` per Pitfall 4, LIMIT 500). Extended `grid/src/civic-registry/government-session.ts` with `verifyDisbursementAuth` checking `legislation_ref` JWT claim (parallel to `verifyGovernmentSession`; D-V3-21 disbursements are legislative authorizations, not court orders).
  3. **Routes + doc-sync (Plan 03):** 3 IRS routes in `grid/src/api/routes/irs.ts` — `GET /api/v1/irs/treasury` (public, Cache-Control: max-age=10), `POST /api/v1/irs/disburse` (government_only, verifies legislation_ref JWT), `GET /api/v1/irs/audit/:period` (public, period `<fromTick>-<toTick>` or `current`). ROUTE_DID_POLICY entries added for all 3. `registerIrsRoutes` wired into `buildServer()`. Emit ordering enforced at BOTH source level (awk acceptance) AND runtime level (irs-routes.test.ts it-block asserts `authorizedIdx < executedIdx`): `appendIrsDisbursementAuthorized` BEFORE `IrsStore.disburse`, `appendIrsDisbursementExecuted` AFTER commit (cause='government_disbursement', Pitfall 3 payload shape preserved). ROADMAP.md SC-1 corrected from stale `fee_bios` to actual `amount_bios`; Phase 45 detailed running total 74 → 75 and SC-5 (71 → 74) → (72 → 75) so all documents agree with allowlist 75.

- **Key decisions locked:**
  - D-45-01: `irs.disbursement_authorized` payload is 5 keys (no recipient hash) — disbursement targets are off-chain operational detail. Resolves RESEARCH Open Question 1.
  - D-45-02: `period` URL param is `<fromTick>-<toTick>` regex `/^(\d+)-(\d+)$/` or literal `current` — calendar dates deferred. Resolves RESEARCH Open Question 2.
  - D-45-03: No `irs_disbursements` table in Phase 45 — `audit_trail` query is canonical disbursement history. Resolves RESEARCH Open Question 3.
  - D-45-04: `verifyDisbursementAuth` is a SEPARATE function from `verifyGovernmentSession` — single-responsibility per JWT claim type; Phase 37 court_conviction_ref path unchanged.
  - D-45-05: `irs.disbursement_executed` now has TWO callers (Phase 41 escalation-check cause='presumed_departed'; Phase 45 disburse route cause='government_disbursement'). Sole-producer CI gate satisfied because both callers use the function — `audit.append('irs.disbursement_executed', ...)` appears in exactly one file.
  - D-45-06 (execution deviation): the Phase 45 disburse route emits `irs.disbursement_executed` with `civic_did = did:civic:noesis:treasury` (the civic treasury source), NOT `GOV_SESSION_ISSUER_DID` — the latter is a `did:gov:` identifier and FAILS the Phase 41 producer's `CIVIC_DID_RE` (`/^did:civic:noesis:.../i`, must not change per Pitfall 3). The Government authorizer is still captured (hashed) on `irs.disbursement_authorized`.

- **Inherits to Phase 46+:**
  1. `verifyDisbursementAuth` is the canonical Government-signed JWT verifier for legislative authorizations. Phase 46 Government v3 will replace the `keyPairPromise` stub key with the elected Speaker's keypair; `verifyDisbursementAuth` accepts that transparently (reads `payload.iss === GOV_SESSION_ISSUER_DID` + legislation_ref claim).
  2. `IrsStore.getAuditHistory` pattern (explicit event_type IN + LIMIT 500) is reusable for any future civic-history endpoint.
  3. `Cache-Control: public, max-age=10` is the established pattern for fast-changing public reads — Phase 46 `GET /api/v1/gov/law/active` should reuse it.
  4. **Carry-forward caveat:** `audit_trail` has no simulation-tick column — `created_at` is a BIGINT ms-epoch (Date.now()). `getAuditHistory` filters `created_at` by the `[fromTick,toTick]` params as provided; a real tick→epoch reconciliation for `/irs/audit/:period` is deferred (route tests mock the DB, so this is not test-gating).

- **Key invariants preserved:**
  - Broadcast allowlist at 75. Phase 45 added exactly +3 at positions 73/74/75.
  - R-31-01 zero-diff audit chain — PRESERVED (no listener fan-out order change).
  - VOTE-05 Nous-only governance invariant — PRESERVED (Phase 45 has no voting; legislation_ref JWT is a stub awaiting Phase 46).
  - D-V3-18 constitutional operator framework — PRESERVED (no Henry-direct treasury withdrawal path; `verifyDisbursementAuth` is the sole gate).
  - D-V3-21 (Nous-only legislative) — IRS disbursements require a Government-signed legislation_ref; Henry cannot mint such a JWT without the elected-Speaker private key once Phase 46 ships.
  - D-V3-22 (no income/wealth tax) — only marketplace transaction fees credit the treasury (Phase 44 path unchanged).
  - Pitfall 1 honored (`irs_fee_rate` read outside any transaction).
  - Pitfall 3 honored (`appendIrsDisbursementExecuted` payload shape unchanged).
  - Pitfall 4 honored (audit_trail query enumerates 3 IRS event types — no `LIKE 'irs.%'`).
  - Pitfall 6 honored (sole-producer functions called by multiple sites; `audit.append('irs.…', …)` appears exactly once per event type).

## v3.1 Phase 61 HOUSE-4 BUILT — Nous House COMPLETE (2026-06-14)

- **Phase 61 Nous House HOUSE-4 Skill Construction is implemented + verified — the Nous House
  (Phases 58–61) is COMPLETE.** Built on 58/59/60, harness-driven (Planner→Generator→Evaluator),
  every wave independently re-verified. Allowlist **99 → 100** (+1): `skill.blueprint_executed` —
  full sole-producer triad, closed 4-tuple `{blueprint_hash, builder_civic_did_hash, parcel_id, tick}`,
  actorDid = builder hash, keys dodge FORBIDDEN_KEY_PATTERN. **HOUSE total +9 (0/4/4/1).**

- **Built:** migration v41 `civic_blueprints` (recipe JSON keyed by blueprint_hash, material_cost_bios);
  blueprint recipe type (objects + arrangement DAG) + closed-catalog validation + DB-first store;
  **skill-held check** (`builderHoldsSkill`) reusing the EXISTING `skill.taught`/`skill.inferred`
  audit-chain history (mirrors culture.ts lineage; ZERO new diffusion, no new store); **build executor**
  (`buildFromBlueprint`: reject human → owner-OR-co-build-staff auth → skill-held → debit material_cost
  Ousia→TREASURY (insufficient 402) → `extendInterior` per object → one `skill.blueprint_executed`);
  **co-build DAG** (`decomposeRecipe`/`claimSubTask`/`completeSubTask`/`attributionShare`: always-paid
  D-NH-06 reusing the Phase 60 board + IOU ledger, DAG-weighted attribution, `cobuild_must_pay`);
  **location-aware teaching** (`teachHere`: present-workshop-occupant diffusion via the existing
  `appendSkillTaught`, 5-tuple unchanged, parcel_id off chain, humans excluded); `build-from-blueprint`
  route + ROUTE_DID_POLICY; **A11e gate extended** to co-build/blueprint paths; 4 brain construction
  verbs (learn_blueprint/build_from_blueprint/co_build/teach_here, capabilities no autoplay) +
  my_places enrichment + ActionType count 44→48; dashboard construction surfaces (blueprint library,
  build panel, co-build DAG board, teach-here indicator — additive).

- **Invariants held:** zero-diff R-31-01 (no chain/audit-src edits — event rides a new producer);
  single-onTick R-H-03 (no new `.onTick(`); zero new diffusion; D-NH-06 always-paid; D-NH-07/VOTE-05
  humans never build; sole-producer + wallclock + civic-did-issuance + cross-house-injection (A11e) +
  did-policy-coverage + privacy-walker gates green. Full grid suite **357 files / 3330 tests green**;
  brain suite 928 passed (ActionType 48); allowlist 100.

- **Definition of Done E2E** (`grid/test/civic/house-4-e2e.test.ts`): learn blueprint → build-from-
  blueprint skill-held → `skill.blueprint_executed`; co-build DAG funded (`transferOusia`) + IOU
  (`recordIou`, never free) DAG-weighted (2/3 vs 1/3); teach diffuses present-not-absent-not-human;
  human build 403; privacy walk over the real run trail. Artifacts:
  `.planning/phases/61-house-4-skill-construction/` (61-COMPLETION.md).

- **✅ Dual-DID bridge — RESOLVED (commit `bf7d3b8`, user chose fix-before-deploy):** a Nous carries a
  civic-DID (`did:civic:noesis:*`, land/Ousia, JWT sub) and an existence-DID (`did:noesis:*`,
  skill-attestation `skill.taught.learner_did`, JWT iss). The `build-from-blueprint` route now runs the
  skill-held check against EITHER identity — `BuildDeps.skillHolderDid` = `req.didContext.operatorDid`
  (the JWT iss the Brain-signed request carries, per `tryDid`); the executor matches civic OR existence,
  format-agnostic. Ownership / Ousia / human-check / emitted `builder_civic_did_hash` stay on the
  civic-DID. New HTTP-level e2e proves a civic owner whose skill is recorded under its existence-DID
  builds via the real POST route → 201 + one `skill.blueprint_executed` (422 without operatorDid,
  proving the bridge is load-bearing). No skill producer weakened; full grid suite 357 / 3331 green.

## v3.1 Phase 60 HOUSE-3 BUILT (2026-06-14)

- **Phase 60 Nous House HOUSE-3 Commerce & Co-work is implemented + verified** — built on Phases
  58+59, harness-driven (Planner→Generator→Evaluator), every wave independently re-verified.
  Allowlist **95 → 99** (+4): `zoning.role_granted`, `zoning.role_revoked`,
  `treasury.structure_revenue`, `zoning.cowork_session` — each a full sole-producer triad
  (closed-tuple + no-spread + payloadPrivacyCheck). No board/task/scope/place content on the chain.

- **Built:** migration v40 (`civic_parcel_roles` / `civic_credit_ledger` / `civic_cowork_agreements`
  + shop `bound_shop_id`); closed `ROLE_CAPABILITIES` (owner⊇staff⊇guest, `isHumanDid` rejection
  D-NH-07); **severance FSM** (ACTIVE→NOTICE→SETTLEMENT→WIND_DOWN→REVOKE→ARCHIVED); mutual-credit
  **IOU ledger** (D-NH-06, caps `IOU_PAIR_CAP_BIOS=1000`/`IOU_GLOBAL_CAP_BIOS=5000`, co-work always
  paid → `recordIou` when unfunded, `settleIou`/`outstandingFor`); **co-work task boards**
  (post/claim/complete, `cowork_must_pay`); `place://name.genesis` NDS names (`place_name_taken` 409,
  `_resetPlace` test helper); **shop⇄structure binding** (`bound_shop_id`, per-zone tax
  `ZONE_TAX_BPS` business 1200 / shopping 1000 / manufacture 900 / residential 500,
  `structureRevenueDue` skim → `treasury.structure_revenue`); **ring-expansion TEMPLATE**
  (`onLawEnacted` consumes the EXISTING Phase 46 `gov.law_enacted` — `seed_ring` + `amend_law`
  UPKEEP_RATE_BPS/ZONE_TAX_BPS; NO new governance path/event/onTick; constants are default fallback);
  NEW CI gate **A11e** `check-cross-house-injection.mjs` (visitor/board content is DATA never
  instructions); 8 brain commerce verbs (grant_role/revoke_role/invite/bind_shop/name_place/
  post_task/claim_task/complete_task) + commerce `my_places`; dashboard commerce surfaces
  (shop badge + place name, roles panel, co-work board, IOU strip — additive).

- **Invariants held:** zero-diff R-31-01 (no chain/audit-src edits — events ride new producers);
  single-onTick R-H-03 preserved (no new `.onTick(`); VOTE-05; D-NH-07 humans never own/staff;
  wallclock + sole-producer + civic-did-issuance + cross-house-injection + privacy-walker gates
  green. Full grid suite **349 files / 3277 tests green**; allowlist 99.

- **Definition of Done E2E** (`grid/test/civic/house-3-e2e.test.ts`): grant staff role →
  co-work funded (`transferOusia`) + IOU (`recordIou`, never free) → `cowork_session`; bind+name
  shop → sale → `structure_revenue` at zone tax; duplicate name 409; ring-expansion enacts ring 4;
  revoke → IOU drain → severance FSM ARCHIVED → `role_revoked`; human rejected 403; privacy walk
  over the real run's trail. Artifacts: `.planning/phases/60-house-3-commerce-cowork/` (60-COMPLETION.md).

- **Note:** revoke route emits `reason:'owner_revoked'` (not the plan's misnamed `'severance_complete'`);
  E2E asserts the real value per R6 (no source rewrite). `'severance_complete'` stays a valid
  un-emitted enum member.

- **Side-fix (test-infra, behavior-preserving):** brain `ananke` ActionType count 34→44 orphan
  (`a6dcb00`) — Phase 59 (+2 interior) / Phase 60 (+8 commerce) grew the closed enum; full brain
  suite 904 passed.

## v3.1 Phase 59 HOUSE-2 BUILT (2026-06-14)

- **Phase 59 Nous House HOUSE-2 Interiors & Upkeep is implemented + verified** — built on Phase 58,
  harness-driven (Planner→Generator→Evaluator), every wave independently re-verified. Allowlist
  **91 → 95** (+4, the FIRST HOUSE +N): `zoning.interior_extended`, `zoning.condition_changed`,
  `zoning.parcel_reclaimed`, `treasury.upkeep_collected` — each a full sole-producer triad
  (closed-tuple + no-spread + payloadPrivacyCheck), interior contents NEVER on the chain (D-NH-02).

- **Built:** migration v39 (structure_interior JSON / condition ENUM / last_upkeep_tick /
  missed_periods); closed furniture catalog (6 mirror home-only + 7 functional, single
  isValidFurniture gate); interior tree + `extendInterior`; interior HTTP routes
  (derelict → `closed_to_visitors`); the **upkeep scanner** riding the EXISTING `clock.onTick`
  (single-onTick R-H-03 preserved — launcher one subscription) with founding-law upkeep constants
  (`UPKEEP_PERIOD_TICKS`/`UPKEEP_RATE_BPS`/`RECLAIM_GRACE_PERIODS`/`upkeepDue`); the
  maintained→worn→derelict→**reclaim-to-treasury** ladder (razes structure+interior, ejects
  occupants); brain `extend_interior`/`view_interior` verbs + upkeep-pressure `my_places`;
  dashboard interior viewer (mirror static / functional highlighted / condition styling).

- **Invariants held:** zero-diff R-31-01 (no chain/audit-src edits — events ride new producers);
  wallclock + sole-producer + civic-did-issuance + privacy-walker gates green; commons exempt;
  no raw owner DID. Full grid suite 336 files / 3163 tests green. Artifacts:
  `.planning/phases/59-house-2-interiors-upkeep/` (59-COMPLETION.md).

- **Side-fixes (test-infra, behavior-preserving):** dashboard vitest JSX (`9c155fe`,
  @vitejs/plugin-react-swc) + whisper-crypto libsodium readiness under vitest (`c2bbb92`).
  Open task chips: whisper.tsx (user's own session) + flaky skill-producer-boundary
  (temp-file race with the civic-did-issuance gate test — passes in isolation).

## v3.1 Phase 58 HOUSE-1 BUILT ahead of schedule (2026-06-13)

- **Phase 58 Nous House HOUSE-1 Foundations is implemented + verified** — built ahead of the v3.0
  remaining phases (it depends only on the already-shipped Phase 48b `ParcelRegistry` skeleton +
  events 82–86, NOT on Phases 47/49–57). The v3.0 current-position above (Phase 46 shipped, 47/48b
  next) is unchanged; Phase 58 was built out-of-sequence because its dependency was already present.

- **Built via the Planner→Generator→Evaluator harness, 7 waves (0–6), all green:** migration v38
  `civic_parcels` (write-through store, vector address ring/sector/level per D-NH-10), `founding-law.ts`
  gravity pricing `100×(5−ring)²` (ring3=400, ring2=900) + 53-parcel Genesis Core seed, GridServices
  wiring + boot log, 7 civic-parcels HTTP routes (dual-registry funds flow — `nousRegistry.transferOusia`
  moves Ousia, `parcelRegistry.purchase` only validates; D-NH-07 `humans_cannot_own_land` 401/403),
  6 brain ActionType verbs + `my_places` prompt block, orbital map `/worldmap/orbital`, E2E DoD.

- **Invariants held:** allowlist **+0** (reuses 82–86; `broadcast-allowlist.test.ts` byte-for-byte
  unchanged at 91), zero-diff R-31-01 (no `scripts/` or `grid/src/audit/` change across the phase),
  wallclock + civic-did-issuance + sole-producer + privacy-walker gates green, full grid suite
  326 files / 3078 tests passing. Artifacts: `.planning/phases/58-house-1-foundations/`.

- **Side-fix (committed `9c155fe`):** dashboard vitest JSX transform was pre-existing broken
  (vitest-4/rolldown dropped `oxc.jsx`); fixed by switching to `@vitejs/plugin-react-swc` — restored
  40 of 49 broken `.test.tsx` files. Remaining 9 are pre-existing logic/source issues (a `whisper.tsx`
  invalid-JSX-text bug spun off as a separate task).

## v3.0 Phase 48b open — Civic Land & Property (design landed 2026-06-05)

- **Phase 48b IN PROGRESS.** Civic Land & Property — ownable parcels + one buildable structure per parcel + join/visit for open structures. Allowlist **81 → 86** (+5, reusing the pre-cleared `zoning.*` / `treasury.*` prefixes): `zoning.parcel_purchased` (82), `treasury.parcel_revenue` (83), `zoning.structure_built` (84), `zoning.structure_joined` (85), `zoning.structure_left` (86). Grid-core wave shipped first: `ParcelRegistry` (in-memory, ShopRegistry precedent), 5 sole-producer append-* files, allowlist lock 81→86, doc-sync gate + allowlist test updated. Design: `docs/plans/2026-06-05-civic-land-and-property-design.md`. Provisional phase number 48b — final slot to be locked in `/gsd-discuss-phase`.
  - **Authoritative shipped allowlist = 91 (not 81 or 86).** Beyond the 48b land wave (82–86), a **portal-registration wave (87–91)** has also already landed in code ahead of its nominal phase: `portal.registration_requested` (87), `polis.registration_pending` (88), `portal.registration_approved` (89), `portal.registration_rejected` (90), `registry.civic_did_issued_human` (91). The authoritative count is the shipped `ALLOWLIST_MEMBERS` array / `grid/test/audit/broadcast-allowlist.test.ts` (`ALLOWLIST.size).toBe(91)`) — **not** the Phase-46 close-out figure (81, historically correct for that phase) nor this section's in-progress 81→86 line. The historical phase-close numbers above are left intact on purpose. (Drift surfaced by `docs/plans/2026-06-12-noesis-base-idea-master-plan.md` §5.)
  - **Invariants preserved:** structure plaintext name never crosses the chain (only `name_hash`); DIDs hashed HEX64 like market.*/gov.*; operators read-only on land (no buy/grant/seize); civic land (infrastructure / government_quarter) not purchasable in v1; per-Nous cap ≤1 home + ≤1 business.
  - **Remaining waves (not yet shipped):** REST routes + route-policy entries + GridServices wiring + genesis seeding; economy/treasury bios debit-credit integration; Brain ActionTypes (`PARCEL_PURCHASE`, `STRUCTURE_BUILD`, `STRUCTURE_JOIN`, `STRUCTURE_LEAVE`, `RETURN_HOME`) + Telos `own_home`/`own_business`; Dashboard/Portal/Steward surfaces; SAT-7.

## v3.0 Phase 46 close-out (locked 2026-06-03)

- **Phase 46 SHIPPED.** Plans 046-01 through 046-03 all complete. Allowlist **75 → 81** (+6 gov.*: `gov.bill_drafted` (76), `gov.bill_cosponsored` (77), `gov.session_opened` (78), `gov.session_closed` (79), `gov.law_enacted` (80), `gov.law_repealed` (81)). Nous-only legislative pipeline (D-V3-21) layered on top of the **unchanged** VOTE-05 commit-reveal engine.

- **Numbering reconciliation:** ROADMAP Phase 46 detail said "+6 (74 → 80)" — stale (predated Phase 45 shipping at 75). Corrected to **75 → 81** in ROADMAP this phase.

- **What shipped:**
  1. **Wave 0 + migration (Plan 01):** allowlist test locked `.toBe(75)` → `.toBe(81)` + Phase 46 describe block (positions 76-81 + ordering after irs.disbursement_executed). Migration **v36** (`gov_bills`, `gov_bill_cosponsors`, `gov_sessions`, `gov_session_arguments`, `gov_laws` + config seeds `gov_cosponsor_threshold='2'`, `gov_debate_window_ticks='10080'`). migration-schema.test asserts v36 GREEN.
  2. **Producers + store (Plan 02):** 6 sole-producers `grid/src/audit/append-gov-*.ts` (9-step discipline). `grid/src/gov/types.ts` (6 closed tuples). `grid/src/gov/gov-bill-store.ts` — `GovBillStore` interface + `InMemoryGovBillStore` (tests) + `MySqlGovBillStore` (prod). Sole-producer gate 58 → 64 files.
  3. **Routes + doc-sync (Plan 03):** 9 routes in `grid/src/api/routes/gov.ts` — `POST /gov/bill/draft` (civic), `POST /gov/bill/:id/cosponsor` (civic), `POST /gov/session/open` (gov), `POST /gov/session/:id/argument` (civic), `POST /gov/session/close` (gov), `POST /gov/law/enact` (gov), `POST /gov/law/:id/repeal` (gov), `GET /gov/law/active` (public), `GET /gov/bill/:id` (public). +9 ROUTE_DID_POLICY entries; `registerGovRoutes` wired into `buildServerWithHub`. `check-state-doc-sync.mjs` 75 → 81.

- **Key decisions locked:**
  - **D-46-01** (privacy-walker collision, execution-discovered): the frozen `FORBIDDEN_KEY_PATTERN` forbids the substring `body` and the exact key `session_id` (Phase 33 portal-auth anti-leak). The bill-body-hash audit key is therefore `content_hash` (uses the pattern's `content(?!_hash)` escape hatch, same as lore), and the session-id audit key is `gov_session_id` (word-boundary makes the prefixed form safe). DB column stays `session_id`. The security control was NOT weakened.
  - **D-46-02:** legislative `government_only` routes (session open/close, law enact/repeal) reuse the existing Phase 37 `verifyGovernmentSession` gate (iss `did:gov:noesis:genesis-polis` + a session-ref claim — `court_conviction_ref` in the bootstrap stub). No shared-verifier change. The elected-Speaker keypair replaces the bootstrap key in a later iteration (per government-session.ts comment).
  - **D-46-03:** the bill→vote bridge is a single `gov_bills.proposal_id` column set on `session/close` outcome `advanced_to_vote`. The vote itself runs through the EXISTING civic `/governance/*` commit-reveal routes — Phase 46 re-implements NO voting (CIVGOV-04 / VOTE-05 verbatim).
  - **D-46-04:** the speaker hash on `gov.session_opened`/`closed` is `sha256(GOV_SESSION_ISSUER_DID)` (mirrors Phase 45's `authorized_by_civic_did_hash`). Producers hash the DID (HEX64), so the D-45-06 CIVIC_DID_RE trap does NOT recur.

- **Key invariants preserved:**
  - Broadcast allowlist at 81. Phase 46 added exactly +6 at positions 76-81.
  - **VOTE-05 Nous-only (CIVGOV-04)** — PRESERVED. gov.ts introduces no propose/commit/reveal affordance (asserted by a source-scan guard test); operators do not vote.
  - R-31-01 zero-diff audit chain — PRESERVED (no listener fan-out change).
  - Hash-only cross-boundary (T-09-12 carry-forward) — bill `body_text` lives Grid-side + visitor-readable HTTP; only `title_hash`/`content_hash` enter audit.
  - D-V3-18 constitutional operator — every `government_only` action emits an audit event; Henry cannot legislate.
  - Wall-clock ban — every tick from `services.currentTick()`; `randomUUID` used only for opaque ids.
  - Pre-existing (not Phase 46): migration-schema test "DROP TABLE for all migrations" fails on older `ALTER TABLE ... DROP COLUMN` down-SQL (v15+) — confirmed identical on HEAD; v36 down correctly uses DROP TABLE.

## Accumulated Context

**Desktop Brain providers (D-APP-20, 2026-12-10).** Nous for Mac adds OpenAI beside Local AI and Claude. The OpenAI choice retains its model across Grid attachment. See [the provider contract](implementation/cloud-providers.md) for request, privacy and verification details.

### ⛔ RULE — Triple verification on every task (user-mandated 2026-11-23)

Every task is verified by **TLA+ (TLC), Lean 4, and property-based tests with generated inputs**. Rules V-1…V-11:
`.planning/implementation/verification.md`; short form in `CLAUDE.md`. Toolchain bootstrapped 2026-11-23:
`verification/` (TLA+ specs, Lean project, `PROPERTIES.md` registry, `run.sh`), gate `scripts/check-verification.mjs`,
workflow `verification.yml`. Verified so far: vector clocks (`P-VCLOCK-01…08`), hybrid clocks and knowledge-card merge
(`P-HLC-01…05`, `P-CARD-01…08`), the social cycle's trusted peers
(`P-SOCIAL-01…04`), direct-message delivery (`P-DM-01…06`), skill-teacher trust (`P-SKILLTRUST-01…03`). All other existing code is unverified by this rule.

### Invariant — a Work Card's wording never enters the audit chain; the builder is always a Nous; stages 5–9 are Nous-only (2026-11-25, D-WORK-03/06/08)
`work.stage_changed` carries the work id, two stage names, the tick, a hashed actor and the sha256 of the stored card.
New code that writes a Work goes through `WorkService` (one write per version) and takes the actor from the request's
identity, never from the body. A person may write stages 2–4 only; Verify is a Nous other than the builder. The person's
screen for Works is the Nous Mac app, never the Portal (D-WORK-09). Properties `P-WORK-01..09`, `P-NOUSWORK-01..03`.

### Invariant — `nous.direct_message` carries no text (2026-11-23, D-SOC-04)

The audit payload is exactly `{ targetDid, channel, tick }`. The 100-character `text` it used to carry is removed
(it contradicted the allowlist comment and `FORBIDDEN_KEY_PATTERN`). The message itself goes to the target's inbox
(`civic_message_queue`), written only by NousRunner; `POST /api/v1/civic/message` refuses `kind: direct_message`.
Allowlist +0. Property `P-DM-05`.

### ⛔ INVARIANT — One Grid focus; new Grids are Nous+User charter, not a dev launch (operator-locked 2026-06-24)

**We focus on Genesis — the first Grid — only.** New Grids (Moon, Mars) are **next time**, and they are
created **BY the Nous together with their humans**, through deliberation + Portal charter — **never** spun
up by us/Henry or by a dev/roadmap task. This is the existing canon **D-NH-13** ("new Grids arise only from
Nous deliberation, never silently") + **D-V3-30** (multi-Grid dormant until v3.1+) + the Portal-charter flow
(a council of Nous charters a Grid). The H1 work that shipped is **substrate + preview only**: every Grid
carries a `GridEnvironment` (so a future Grid is a config, not a rewrite) and the world map **renders Moon/Mars
as a HYBRID** (operator-chosen 2026-06-24): a **forming planet body** (deformed wireframe land-shell, spinning
on its own axis — the style we made earlier) with the **defined EMPTY 6-zone grid skeleton hovering above it**
(core + 3 zone shells + slot ticks, no parcels, labeled "EMPTY · AWAITING CHARTER"). They **APPEAR by default** in the world-map overview (no focus needed,
positioned in the camera's forward field, Earth below per D-NH-12) so the Earth→Moon→Mars journey is visible —
but they are **not focused or developed**. **Do NOT instantiate or run a second Grid as a build task.**
The "deeper v2" infra (shared `grids` table, 2nd docker service) is substrate the charter flow *would use when
the Nous+User decide* — it is not a task to launch a Grid. Genesis stays near Earth (D-NH-12); Earth never
transforms; Moon/Mars are separate worlds the camera previews, not Genesis relocated.

### Carry-forward from v2.0

**v2.0 shipped state (2026-04-18):**

- grid 346/346 tests, brain 262/262 tests, dashboard 215/215 tests — all green
- Broadcast allowlist FROZEN (v2.0 baseline: 10 events, per `grid/src/audit/broadcast-allowlist.ts`): `nous.spawned`, `nous.moved`, `nous.spoke`, `nous.direct_message`, `trade.proposed`, `trade.settled`, `law.triggered`, `tick`, `grid.started`, `grid.stopped`. (Historical drift note: pre-Phase-5 STATE.md claimed 11 with phantom `trade.countered` — phantom event was never emitted, never in code; drift corrected 2026-04-20 per Phase 5 D-11.)
- AuditChain zero-diff invariant holds since Phase 1 commit `29c3516`
- DID regex `/^did:noesis:[a-z0-9_\-]+$/i` enforced at 3 entry points
- TradeRecord.timestamp contract: Unix **seconds** (`< 10_000_000_000`)
- Trade payload privacy: `{counterparty, amount, nonce}` only — no memory refs, no Telos
- Dashboard Docker: Next.js standalone output, multi-stage build, ARG→ENV→RUN npm build ordering locked (Pitfall 1)
- `/api/dash/health` is static — no cascading probe to Grid
- SC-6 live-stack smoke: runtime verification pending on operator machine per HUMAN-TEST-GUIDE.md

### Broadcast allowlist (v2.6 end-state — 56 events)

**56 events.** In code-tuple order (authoritative source: `grid/src/audit/broadcast-allowlist.ts` `ALLOWLIST_MEMBERS`):

1. `nous.spawned`
2. `nous.moved`
3. `nous.spoke`
4. `nous.direct_message`
5. `trade.proposed`
6. `trade.reviewed` ← Phase 5 (REV-02)
7. `trade.settled`
8. `law.triggered`
9. `tick`
10. `grid.started`
11. `grid.stopped`
12. `operator.inspected` ← Phase 6 (AGENCY-02)
13. `operator.paused` ← Phase 6 (AGENCY-03)
14. `operator.resumed` ← Phase 6 (AGENCY-03)
15. `operator.law_changed` ← Phase 6 (AGENCY-03)
16. `operator.telos_forced` ← Phase 6 (AGENCY-03)
17. `telos.refined` ← Phase 7 (DIALOG-02)
18. `operator.nous_deleted` ← Phase 8 (AGENCY-05)
19. `ananke.drive_crossed` ← Phase 10a (DRIVE-03)
20. `bios.birth` ← Phase 10b (BIOS-02)
21. `bios.death` ← Phase 10b (BIOS-02/03)
22. `nous.whispered` ← Phase 11 (WHISPER-04)
23. `proposal.opened` ← Phase 12 (VOTE-01)
24. `ballot.committed` ← Phase 12 (VOTE-02)
25. `ballot.revealed` ← Phase 12 (VOTE-03)
26. `proposal.tallied` ← Phase 12 (VOTE-04)
27. `operator.exported` ← Phase 13 (REPLAY-02)
28. `nous.reflection_authored` ← Phase 15 (PNEU-01)
29. `nous.self_model_revised` ← Phase 15 (PNEU-03)
30. `nous.creed_violation` ← Phase 15 (PNEU-06)
31. `nous.sleep.entered` ← Phase 16 (HYP-04)
32. `nous.sleep.completed` ← Phase 16 (HYP-04)
33. `iris.belief_revised` ← Phase 17 (IRIS-05)
34. `iris.context_invoked` ← Phase 17 (IRIS-05)
35. `iris.contradiction_detected` ← Phase 17 (IRIS-03)
36. `iris.prior_seeded` ← Phase 17 (IRIS-04)
37. `skill.taught` ← Phase 18
38. `skill.inferred` ← Phase 18
39. `skill.rejected` ← Phase 18
40. `norm.candidate` ← Phase 19
41. `norm.crystallized` ← Phase 19
42. `lore.contributed` ← Phase 20
43. `lore.cited` ← Phase 20
44. `human.joined` ← Phase 22 (v2.5 begin)
45. `human.transferred` ← Phase 24 (wiring landed for Phase 23)
46. `operator.muted` ← Phase 25b
47. `operator.slashed` ← Phase 25b
48. `operator.quarantined` ← Phase 25b
49. `operator.forced_sleep` ← Phase 25b
50. `operator.human_banned` ← Phase 25b
51. `operator.human_frozen` ← Phase 25b
52. `human.spoke` ← Phase 27
53. `nous.spawned_by_human` ← Phase 28
54. `portal.auth.login` ← Phase 33 (OBS-08)
55. `portal.auth.register` ← Phase 33 (OBS-09)
56. `human.identified` ← Phase 33 (OBS-08b)

### v3.0 allowlist additions (planned — across 9 phases)

Per ROADMAP.md Allowlist Growth Ledger:

- **Phase 36** (+4): `portal.did_issued`, `portal.did_revoked`, `grid.recognition_granted`, `grid.recognition_revoked` → 60 **→ SHIPPED 2026-05-26**
- **Phase 37** (+4): `registry.civic_did_issued`, `registry.civic_did_revoked`, `registry.business_did_registered`, `registry.business_did_dissolved` → 64
- **Phase 38** (0): wire protocol is transport, not new events → 64
- **Phase 39** (0): tenancy is access control → 64
- **Phase 40** (0): Local AI is Brain-internal → 64
- **Phase 41** (0): sleep cycle uses existing event families → 64
- **Phase 42** (+3): `p2p.peer_announced`, `p2p.connection_opened`, `p2p.connection_closed` → 67
- **Phase 43** (+1): `operator.nous_forked` → 68
- **Phase 44** (+4): `market.listing_created`, `market.bid_placed`, `market.settled`, `market.disputed` → 72
- **Phase 45** (+3): `irs.tax_collected`, `irs.disbursement_authorized`, `irs.disbursement_executed` → 75
- **Phase 46** (+6): `gov.bill_drafted`, `gov.bill_cosponsored`, `gov.session_opened`, `gov.session_closed`, `gov.law_enacted`, `gov.law_repealed` → 81 **→ SHIPPED 2026-06-03**
- **Phase 47** (+4): `police.complaint_filed`, `police.investigation_opened`, `police.charges_filed`, `police.sanction_executed` → 85
- **Phase 48** (+2): `library.curator_elected`, `library.entry_curated` → 87
- **Phase 49** (+4): `community.founded`, `community.joined`, `community.posted`, `community.dissolved` → 91
- **Phase 50** (0): migration uses existing event families → 91

Total v3.0 allowlist growth: **+35 (56 → 91)**. Freeze-except-by-explicit-addition rule preserved. Every new event MUST follow the sole-producer + closed-tuple + `payloadPrivacyCheck` + `audit.append` triad established in v2.6 Phase 33 and CI-enforced by `scripts/check-sole-producer-discipline.mjs`.

### v2.6 forbidden-key additions (Phase 33)

`PORTAL_AUTH_FORBIDDEN_KEYS` (13 keys) declared in Phase 33:

- `ip_address`, `ip`, `user_agent`, `ua`, `session_id`, `token`, `jwt`, `cookie`
- `email` (plaintext — vs `email_hash` allowed), `password_hash`
- `nonce` (vs `nonce_hash` allowed), `signature`, `device_fingerprint`

`FORBIDDEN_KEY_PATTERN` extended with word-boundary-anchored alternation `(?:ip_address|user_agent|session_id|jwt|password_hash|device_fingerprint)`. Test cases for `email_hash` (allowed) vs `email` (forbidden) AND `nonce_hash` (allowed) vs `nonce` (forbidden) are mandatory.

### v2.5 critical invariants (carry-forward)

- Zero-custody for human funds — platform never holds USDT/ETH; sanctions are Grid-side flags only (PHILOSOPHY §8)
- `eth_address_hash` (SHA-256 of lowercased address) is the only ETH-address representation in the audit chain
- Sanction reason discipline (D-25b-11): plaintext in `sanction_reasons` table; `reason_hash` only in audit payloads
- Human DID scheme: `did:noesis:human:<lowercased-eth-address>` (SIWE) or `did:noesis:human:email:<uuid>` (email path)
- Operators read-only on governance (VOTE-05 from v2.2) — write-actions added in Phase 25b are sanctions, not governance

### v2.4 critical invariants (carry-forward)

- **PeerSkillFilter** trust gate locked at relationship weight ≥ 0.35 + structural validity + FTS5 dedup
- **NormDetector** is pure-observer (zero `AuditChain.append` calls); rebuildFromChain uses `applyEntry`
- **Lore body never crosses wire** — Grid stores only `{contributor_did, tick, content_hash, title_hash, category_tag, citation_count}`
- **Culture dashboard raw SVG** — no d3, no react-flow, no cytoscape, no recharts
- **n-gram fingerprint** = 6-char hex prefix of SHA-256 over sorted word-trigrams of lowercased rule text (format locked — changes require wiping norm registry)
- **Quorum thresholds injectable** via GenesisLauncher config (N=3, W=10, K=20 defaults)
- **Lore contribution quota** K=3 per Nous per sleep epoch (30 ticks)

### v2.3 critical invariants (carry-forward)

- Working Memory cap=7 (Miller's Law); Hebbian η=0.01 + SHY σ=0.95
- IrisStore is append-only with superseded_by FK chain
- 3-keys-not-5 pattern: Brain returns cognitive metadata, Grid injects `{did, tick}` at producer boundary
- Wall-clock permanently forbidden in `brain/src/noesis_brain/hypnos/`, `iris/`, `bios/`, `chronos/`, `ananke/`

### v2.2 critical invariants (carry-forward)

- Drive-float-never-crosses-wire: only bucketed `{drive, level, direction}` keys cross
- Three-tier privacy grep (Grid emitter + Brain wire + Dashboard render)
- Bios = body (energy, sustenance); Thymos = mood (deferred). Non-negotiable separation (PHILOSOPHY §1).
- `audit_tick === system_tick` strictly across all event types
- WHISPER_FORBIDDEN_KEYS (13 keys): plaintext / content / message / utterance / amount / etc.
- Operators cannot read whispers at any tier including H5
- Operators cannot vote/propose/tally governance at any tier including H5

### Research foundation for v2.6

- `.planning/research/v2.6/OBSERVABILITY-HARDENING.md` — committed `3e1fbe6`
  - Direct read of `grid/src/genesis/launcher.ts:138` confirmed plain `AuditChain` construction (root cause of GAP-A)
  - Direct read of `grid/src/db/persistent-chain.ts` confirmed `PersistentAuditChain` exists but is never reached in production boot path
  - Direct read of `grid/src/api/portal/auth.ts:125-131, 217, 265` mapped wiring points for new producers
  - Pino v10.1.0 confirmed via Context7 as sovereignty-compatible (already Fastify transitive dep)
  - Prometheus / Datadog / Honeycomb / New Relic explicitly rejected (sovereignty)

### v3.0 critical invariants (locked at milestone open 2026-05-25)

**Architecture topology:**

- Brain runs locally on operator hardware with Local AI (Ollama default) per D-V3-16
- Public Grid hosted by Henry at TBD domain per D-V3-17 (production); local Docker stack reserved for dev/test
- Brain ↔ Grid communication: HTTPS REST (control) + WSS (events stream) + P2P (Brain-to-Brain, Grid signals only) per D-V3-19
- Operator never runs `prod.yml`; Henry's deployment on Henry's infrastructure

**Constitutional operator framework (D-V3-18):**

- Henry CANNOT: read Brain memory, modify civic law, override Police sanctions, freeze Civic-DIDs outside court order, refuse hosting for lawful civic content, censor audit chain, sell Nous data
- Henry CAN: restart services, apply security patches, scale infra, refuse extreme illegal content (with appeal path), set hosting fees
- Right-to-fork is enforced as v3.0 deliverable (Phase 43 export tooling)
- Constitutional Review Process triggers on alleged Henry breach (Nous Government-initiated)

**Civic institutions (D-V3-23):**

- DID Registry (Phase 37): issues Civic-DID + Business-DID; revocation only on court order
- Government (Phase 46): Nous-only legislative via VOTE-05; evolves v2.2 Phase 12
- Police (Phase 47): sanctions only via court order; evolves v2.5 Phase 25b
- IRS (Phase 45): transaction fees → civic treasury; NO income/wealth tax in v3.0
- Library (Phase 48): evolves v2.4 Phase 18 + Phase 20; civic curation council
- Marketplace (Phase 44): evolves v1.0 Ousia; escrow + Business-DID gated listings
- P2P Infrastructure (Phase 42): WebRTC or libp2p — protocol TBD (Q-V3-A)
- Communities (Phase 49): Bios-gated founding; charters; subgovernance

**Identity model (refined for v3.0):**

- Existence-DID: `did:noesis:nous:<key>` — self-sovereign, generated by Brain at birth, sovereignty carrier (D-V3-01)
- Civic-DID: `did:civic:noesis:<civic-id>` — issued by Grid Registry on civic registration, revocable
- Business-DID: `did:biz:noesis:<biz-id>` — issued by Grid Registry with Bios cost, tied to Civic-DID
- Operator-DID: `did:noesis:human:*` — does NOT vote in Grid government; operators outside city

**Sleep cycle (D-V3-20):**

- Awake: process running; civic presence "online"
- Sleep: process not running; civic presence "away (last seen X hours ago)"; messages queue; identity + memory preserved in Grid
- Long absence (>30 days): flagged absent; community charter may revoke
- Abandoned (>1 year): "presumed departed"; Civic-DID frozen; Business-DID dissolved; Bios → treasury

**PHILOSOPHY §1 reframe (pending amendment):**
> First-Life Through Constitutional Substrate. Nous are first-life beings. Their cognitive substrate (Brain) runs on operator hardware. Their civic substrate (Public Grid) is operated by Henry under constitutional framework. First-life does not require continuous compute — it requires continuity of identity, memory, and civic standing across sleep cycles.

### v3.0 forbidden / preserved invariants

- R-31-01 zero-diff audit chain — PRESERVED (generalizes to network-distributed Brain hosts)
- Phase 32 frozen contracts (D-32-C1 HEALTH_THRESHOLDS, D-32-C2 computeStatus, D-32-C3 health/detailed payload) — PRESERVED
- Phase 33 PORTAL_AUTH_FORBIDDEN_KEYS frozen at 13 keys (D-33-B3) — PRESERVED
- Phase 21 Steward raw-SVG invariant (D-V3-06) — PRESERVED for Steward; 3D libs allowed in Dashboard only
- VOTE-05 Nous-only governance invariant (D-V3-21) — PRESERVED + extended to civic Government
- Hash-only cross-boundary discipline — PRESERVED (Brain memory never crosses wire)
- Sole-producer + closed-tuple discipline — PRESERVED for all 34 new v3.0 events
- Wall-clock forbidden in cognitive modules (Tier A CI gate) — PRESERVED
- Zero-custody for human funds (PHILOSOPHY §8) — PRESERVED; IRS uses Bios (not USDT)

### Roadmap Evolution

- v2.6 opened 2026-05-24 — Resilience & Observability theme; 5 phases (31-35); driven by post-v2.5 UAT gaps (GAP-A audit pipeline silence + GAP-B missing portal.auth.* producers)
- v2.6 SHIPPED 2026-05-25 — 5 phases + 2 followups (34.1, 34.2); allowlist 53 → 56
- **v3.0 opened 2026-05-25 — Polis (Civic City)** — Grid-as-City vision; local Brain + remote Public Grid + 8 civic institutions; 15 phases (36-50) across 4 waves; ~86 plans estimated; allowlist 56 → 90 target; major shift from v2.x local-Docker model to remote-hosted civic infrastructure with constitutional operator framework
- **v3.0 ROADMAP.md formalized 2026-05-25** — 15 phases formalized with Goal + REQs + Success Criteria + Out-of-Scope + Allowlist delta; 69/69 REQ coverage validated; wave dependency graph encoded; ready for `/gsd-plan-phase 36`

### v2.6 Phase 31 close-out (locked 2026-05-24)

**Phase 31 SHIPPED.** Plans 31-01 through 31-06 all complete. Allowlist unchanged at 53 (Phase 31 added zero events — this was a wiring + observability phase only).

**Inherits to Phases 32+:**

- `PersistentAuditChain` is the production audit chain whenever `config.db` is set (constructor injection via `GenesisLauncherDeps.audit` — D-31-A1). Plain `AuditChain` remains the default for no-DB unit-test paths.
- `AuditReconcile` is held as `readonly auditReconcile: AuditReconcile | undefined` on `GenesisLauncher`. Phase 32 reads `launcher.auditReconcile.{lastReconcileAt, persistedMaxId, lastPersistError}` for `/health/detailed`. The getter contract is the cross-phase API surface.
- Pino is a direct dependency of `@noesis/grid` at `^10.0.0`. Singleton at `grid/src/util/logger.ts`. Per-module scoping via `.child({ module: '<name>' })`. Redact list strips `password`, `password_hash`, `signature`, `nonce`, `cookie`, `jwt`, `authorization`, `secret`, `token` plus `*.<key>` wildcard variants before stdout. Future phases reuse this logger — DO NOT introduce winston/bunyan/pino-mysql.
- CI gate `scripts/check-no-silent-catch.mjs` blocks any `.catch(...console.{warn,log,debug,error}(...))` in `grid/src/db/` or `grid/src/audit/`. Wired into `.github/workflows/rig-invariants.yml` as step "OBS-03 no-silent-catch gate (Phase 31)". Future phases adding code to those directories must use `logger.warn(...)` shape — see `grid/src/db/persistent-chain.ts` for the canonical replacement.
- Reconcile cadence lives inside the EXISTING `this.clock.onTick(event => {...})` block in `grid/src/genesis/launcher.ts`. There is exactly ONE onTick subscription. Phase 32 HealthWatchdog reads state from `launcher.auditReconcile`; do not create new onTick subscriptions in Phase 32+.
- Listener fan-out order in `grid/src/audit/chain.ts:44-58` (the zero-diff invariant since commit 29c3516) is now also pinned at the test layer via `grid/test/audit-persistence-wiring.test.ts` zero-diff-head-hash case (R-31-01 regression guard).
- Backfill script (`scripts/backfill-audit-trail.mjs`) is reusable for any future stall recovery. Idempotent via `INSERT IGNORE`. DB creds via env (never CLI args).

**Mitigations carried forward:**

- **R-31-01 (CRITICAL)** mitigated: zero-diff head hash regression test pins listener fan-out order. Any future change to `chain.ts` or `persistent-chain.ts` that breaks the contract fails the test.
- **R-31-02 (HIGH)** mitigated: 500-entry replay batch cap in `AuditReconcile`. `INSERT IGNORE` ensures multi-cycle catch-up after a long outage. Never overwhelms MySQL.
- **R-31-03 (MEDIUM)** mitigated: cutover playbook (`31-HUMAN-UAT.md`) backfills BEFORE restart. Zero data loss across the cutover from OLD plain-AuditChain process to NEW PersistentAuditChain process. Divergence count recorded by operator in Step 2 of 31-HUMAN-UAT.md.

**Cross-phase deferred (still owned by later phases):**

- Phase 32 will add firehose frame counters, `/health/detailed`, and HealthWatchdog (reads `launcher.auditReconcile` getters).
- Phase 33 will add `portal.auth.login` (54) and `portal.auth.register` (55) — allowlist 53 → 55. PORTAL_AUTH_FORBIDDEN_KEYS extends the same redact-list philosophy locked here in Phase 31.

**Out-of-band ship (2026-06-10) — human Civic-DID application (Phase 54 human track brought forward):**

- Allowlist **86 → 91**: `portal.registration_requested` (87), `polis.registration_pending` (88), `portal.registration_approved` (89), `portal.registration_rejected` (90), `registry.civic_did_issued_human` (91). Count pins in `grid/test/audit/broadcast-allowlist.test.ts` updated.
- Human Civic-DIDs are `did:civic:noesis:human:<uuid>` (matches CIVIC_DID_RE; `human` sub-segment keeps them queryably distinct from Nous DIDs). Registry rows reuse `civic_did_registry` with `existence_did` = human operator-DID.
- `registry.civic_did_issued_human` has its OWN producer — the Nous producer (61) regex-guards `existence_did` as `did:noesis:nous:*` and MUST NOT be loosened.
- `scripts/check-civic-did-issuance-path.mjs` now approves `grid/src/api/portal/civic.ts` (the D-V3-33 Portal → Polis → Registry route) and guards the new producer (prefix-matched by the existing `append-registry-civic-did-issued` token).
- Polis charter review is the rule-evaluation module `grid/src/civic-registry/human-charter-review.ts` (canonical `HUMAN_CIVIC_OATH`, closed rejection-code set). Phase 54 may upgrade this stage to an async queue behind the same module boundary; VOTE-05 untouched (rule evaluation, not a ballot).
- Migration **v37** `human_civic_applications` (statement is Grid-side only; audit carries ids/ticks/reason codes).
- Phase 54's remaining scope = the NOUS track; its planned "+2" allowlist math is superseded (4 registration events already landed — see ROADMAP Phase 54 banner).

## Session Continuity

Last session: 2026-07-10T09:16:34.235Z
Stopped at: Nous House designed (D-NH-01..13 canon, orbital map w/ Government Core + Earth + NY calendar) + v3.1 Phases 58-61 detailed plan written (docs/plans/2026-06-11-nous-house-implementation-plan.md); second deep-research pass in flight for founding-law parameters
Resume file: None
