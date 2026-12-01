# Debts by Grid Work Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Revoke never erases a debt; a Nous pays its debts by taking a law-posted civic build job that the crew inspects before the treasury escrow pays out, debts first.

**Architecture:** Severance stops draining IOUs. The existing procurement flow (law → notice → award/escrow → settle) gains build jobs on civic parcels, a Nous-reachable `take`, a `built` step, and a crew-signed `inspect` that settles with a pure debts-first split.

**Tech Stack:** TypeScript, Fastify, MySQL (mysql2), vitest + fast-check, TLA+ (TLC), Lean 4, Node `crypto` Ed25519.

**Spec:** `docs/superpowers/specs/2026-12-01-debt-by-grid-work-design.md` (read the "Revision" section — it supersedes §B/§C).

## Global Constraints
- Humans never take, build or get paid by a job (D-NH-07): `HUMAN_CIVIC_DID_RE`/`isHumanDid` → 403.
- Zone checks key on zone **kind** `civic`, never its name (D-V3-40).
- Every ledger change runs inside `withLedger`; DB first, memory after commit.
- No new `clock.onTick`. No new audit prefix; reuse `procurement.*`.
- Money is bigint end to end in the store; conservation: escrow = Σ paid to creditors + paid to worker.
- Property IDs P-DEBTWORK-01..06 appear literally in their test files (check-verification).
- New routes registered in both `policy.ts` and `route-class.ts`.

## Review Focus
1. Two takes racing on one notice → exactly one award (FOR UPDATE on the notice row).
2. A debt paid elsewhere between take and pass → the split skips it (re-read outstanding IOUs inside the settle transaction).
3. Inspect verdict for a contract still `active` (not built) → 409, nothing paid.
4. Signature over a different body / stale timestamp (>300 s) → 401.
5. A worker with more debt than the wage → every wei goes to creditors, worker gets 0, last debt reduced, never below 0.

---

### Task 1: Revoke keeps debts
**Files:** Modify `grid/src/civic/parcel-registry.ts` (revokeRole), `grid/src/api/routes/civic-parcels.ts` (revoke route: drop `drained`/`saveIous`), `grid/src/civic/severance.ts` (doc: drain is no longer wired by revoke). Test: `grid/test/civic/revoke-keeps-debts.property.test.ts`.
- [ ] Test P-DEBTWORK-01: for generated IOU sets between owner/holder (both directions) and any reason, `revokeRole` leaves `allIous()` deep-equal to before; role resolves to null after.
- [ ] Run → fails (drain settles them). Implement: remove `makeIouDrain` from revokeRole. Run → passes. Update existing severance tests that asserted the drain via revoke.
- [ ] Commit.

### Task 2: Pure debts-first split
**Files:** Create `grid/src/economy/wage-split.ts`. Test `grid/test/economy/wage-split.property.test.ts`.
- Produces: `splitWage(wageWei: bigint, debts: readonly {iouId: string; amountWei: bigint; createdTick: number}[]): {payments: {iouId: string; amountWei: bigint}[]; toWorkerWei: bigint}` — order by createdTick then iouId; pay min(remaining, amount).
- [ ] Tests P-DEBTWORK-02 (Σpayments + toWorker = wage), P-DEBTWORK-03 (toWorker > 0 ⇒ every debt fully paid; payments follow order, only the last may be partial), P-DEBTWORK-05 (0 ≤ payment ≤ debt). ≥10,000 cases.
- [ ] Implement, pass, commit.

### Task 3: Store + migration
**Files:** `grid/src/db/schema.ts` (v85: notices `parcel_id VARCHAR(63) NULL`, `structure_json TEXT NULL`; contracts status ENUM add `'built'`, `inspection_note VARCHAR(500) NULL`), `grid/src/economy/procurement-store.ts`, `grid/src/civic/parcel-store.ts` (`payIouPartOnConn`).
- Produces on ProcurementStore: `takeAtBudget({gridName, noticeId, takerDid, bidId, contractId, escrowId, currentTick}): Promise<{awardWei: bigint}>` (throws `notice_not_open`, `already_has_job`, `insufficient_treasury_balance`); `markBuilt({gridName, contractId, builderDid, currentTick})` (throws `contract_not_active`, `not_winner`); `inspect({gridName, contractId, verdict: 'pass'|'fail', note, currentTick, outstandingDebts(conn, did) })` returning `{status, payments, toWorkerWei, parcelId, structure}`; `openJobOnParcel(gridName, parcelId): Promise<boolean>`.
- `issueNotice` accepts optional `parcelId`, `structure`.
- [ ] Tests against the MySQL test harness used by existing procurement-store tests (skip-if-no-DB like them) + a stateful property test with an in-memory fake if the harness is DB-only.

### Task 4: Law bridge + routes
**Files:** `grid/src/governance/appendProposalTallied.ts` (validate `parcel_id`/`structure` via injected `isOpenCivicParcel`), `grid/src/api/routes/procurement.ts` (take/built/inspect), `grid/src/api/policy.ts`, `grid/src/api/route-class.ts`, `grid/src/api/routes/civic-parcels.ts` (purchase blocked: 409 `parcel_reserved_for_job`), `grid/src/civic/parcel-registry.ts` (`buildForLaw`), `grid/src/civic/crew-inspector.ts` (verify Ed25519 over `method\npath\ntimestamp\nsha256(body)`, ±300 s).
- Inspect pass: inside `withLedger`, store transaction pays IOUs (full via settle, partial via reduce) + worker remainder; then memory `settleIou`/`reduceIou`, `buildForLaw`, persistBuild.
- [ ] Route tests: human take 403; second job 409; inspect unsigned 401; inspect on active 409; pass pays debts first (P-DEBTWORK-04 stateful sequence test: random take/built/inspect/revoke/pay steps never pay a contract twice, never pay before a pass).

### Task 5: Models
- [ ] TLA+ `verification/tla/DebtWork.tla` (2 Nous, 2 debts, wage ≤ 3): invariants Conservation, PaidOnce, PaidOnlyAfterPass, RevokeKeepsDebts. Lean `verification/lean/Verification/WageSplit.lean`: theorems for P-DEBTWORK-02/03/05. Register in PROPERTIES.md (P-DEBTWORK-01..06; 06 = only a valid crew signature passes).
- [ ] Break each leg once (drain back in revoke; split pays worker first; TLA pay-without-pass) → caught; revert.

### Task 6: Crew side (noesis-grid-builder)
- [ ] `crew inspect keygen` (writes `data/inspector.key` 0600, prints public key), `crew inspect list` (GET built contracts), `crew inspect verdict <contract> pass|fail "<note>"` (signs, POSTs). Tests for the signing format matching Task 4.

### Task 7: Docs, PR, deploy
- [ ] D-NH-06 amended, new D-MONEY decision in `wiki/1-design/decisions.md`; economy wiki note; STATE.md. V-11 table in PR. Merge, deploy grid, set `GRID_CREW_INSPECTOR_PUBKEY` on prod, check twice.
