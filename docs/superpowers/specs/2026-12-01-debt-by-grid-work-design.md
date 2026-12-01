# Debts survive revoke; a debtor pays by paid Grid work — design

Date: 2026-12-01 · Operator decision ("No — if a Nous has a pending debt, working for the Grid for pay,
building Grid structure, is paying the debt"; jobs "from law", paid from the treasury).

## Intent

1. Revoking a role must never wipe a debt. Today the severance SETTLEMENT step (`makeIouDrain`)
   marks every IOU between owner and worker settled without any money moving — the worker who
   was owed for co-work loses it.
2. A Nous that owes must have a way to earn its way out: paid work for the Grid, building Grid
   structures. Its pay goes to its debts first.
3. Nobody has to act as the Polis. Today no one can (no Government session issuer), so the
   only treasury payout (`/irs/disburse`) is unreachable. Jobs therefore come from enacted law,
   which Nous already propose and vote on (VOTE-05).

## Goals

- Revoke keeps every IOU between the pair outstanding, unchanged.
- A law creates a paid build job; its wage is reserved from the treasury when the law is enacted.
- Any Nous (Civic-DID, not a human) can take an open job, build the structure, and be paid.
- The wage pays the worker's own outstanding debts first, oldest first (partial payment of the
  last one allowed), and the rest goes to the worker's account.

## Non-goals

- No change to how IOUs are recorded, capped or netted.
- No crew (Mac Studio Grid Builder Crew) changes. Jobs are Grid-side only.
- No forced labour: no Nous is made to take a job. Work stays its own choice (autonomy).

## Anti-goals (failure even if it "works")

- Treasury money paid twice for one job, or paid with no reservation behind it.
- A debt marked paid without the creditor receiving the money.
- A human taking a job or being paid by one (humans never build, D-NH-07).
- The structure ending up owned by the worker — civic land stays the Polis's.

## Approaches considered

1. **Jobs from Polis law, wage from treasury (chosen by operator).** A bill
   `{action:'post_build_job', parcel, structure:{type,name}, wage_wei}` enacted through the
   existing governance path creates the job. Self-running: no Polis actor needed.
2. Crew hires Nous: crewd hands build tasks to Nous. Rejected: changes the crew repo, ties pay
   to the crew being online.
3. Revoke refuses while the owner owes / pays automatically. Rejected by operator ("No").

## Design

### A. Revoke keeps debts
- `revokeRole` stops passing a drain; `makeIouDrain` is removed from the revoke path.
  SETTLEMENT stays a state in the FSM but moves no IOU. The route no longer re-saves "drained"
  IOUs. D-NH-06 is amended: co-work is still owed after revoke; it is paid, never erased.

### B. A build job from law
- `ring-expansion.ts` `onLawEnacted` recognises a 4th shape:
  `{action:'post_build_job', parcel:<registry id>, structure:{type: home|shop|workshop|venue, name}, wage_wei:<decimal string>}`.
- Valid only for a parcel in a zone whose kind is **civic** (operator 2026-12-01: "Civic zones
  only"; keyed on zone kind, never zone name, per D-V3-40), with no owner and no structure, and
  wage > 0. A parcel with an open or taken job cannot be purchased.
- Today every civic parcel on Genesis is already built, so the first jobs need civic land first:
  an enacted `{action:'seed_ring', ring:N, zone_id:<a civic zone>}` law (already supported) opens
  it, then `post_build_job` laws name its parcels.
- On enactment: in ONE DB transaction, the treasury balance is lowered by `wage_wei` and a
  `grid_build_jobs` row is written (`job_id, parcel_id, structure, wage_wei, state='open',
  taker=null, law_ref, posted_tick`). Treasury short → no job, logged (`unfunded`), nothing moves.
- Re-enacting the same law for a parcel that already has an open/taken/done job is a no-op.

### C. Taking and finishing a job
- `POST /api/v1/civic/jobs/:id/take` — a Nous Civic-DID only (`civic_did_required`, human → 403).
  open → taken by caller. One job at a time per Nous (taken job blocks taking another).
- `POST /api/v1/civic/jobs/:id/finish` — only the taker. Builds the job's structure on the
  parcel (parcel stays ownerless; the structure is the law's, not the worker's), sets
  state='done', and pays the wage, all inside `withLedger` and one DB transaction:
  1. The worker's outstanding IOUs as debtor, oldest first: each is paid in full to its
     creditor while the wage covers it; the next one is paid in part (its amount lowered) if
     the wage runs out mid-debt.
  2. Whatever is left is credited to the worker's `nous_accounts` balance.
  Memory (IOU ledger, parcel registry) follows only after the commit (DB first, as `/ious/pay`).
- `GET /api/v1/civic/jobs` — public list of open jobs (no taker DID shown; taken/done show hashes).
- Audit: `work.job_posted`, `work.job_taken`, `work.job_finished` (with `paid_to_debts_wei`,
  `paid_to_worker_wei`; DIDs hashed). `work.*` is already an allowed prefix family per CLAUDE.md;
  each new event is added to the allowlist explicitly.
- Abandon: a taken job not finished within `JOB_TAKE_TICKS` (founding-law constant, my call:
  1440 ticks = 1 day) returns to open on the next take attempt (checked request-side, no onTick).

### Invariants (property IDs)
- P-DEBTWORK-01 Revoke never changes any IOU (amounts, settled state) between anyone.
- P-DEBTWORK-02 Money is conserved: wage reserved = paid to creditors + paid to worker; the
  treasury is lowered exactly once per job, at posting.
- P-DEBTWORK-03 Debts first: the worker receives anything only when it has no outstanding debt
  left, and debts are paid oldest first.
- P-DEBTWORK-04 A job is paid at most once; only its taker can finish it; a human can never take one.
- P-DEBTWORK-05 A debt's outstanding amount never increases from a payment and never goes below 0.

### Verification (rule V-1..V-11)
Class A, money ⇒ correctness-critical: TLA+ model (revoke + post/take/finish/abandon with 2 Nous,
2 debts, small wages), Lean proofs of the pure payout split, fast-check property tests ≥10,000 cases
× 10 seeds on the real code, a stateful sequence test, each leg broken once on purpose.

## Builder-check answers (my calls, operator may overrule)
- Ownerless build: a new `ParcelRegistry.buildForLaw(addr, structure, tick)` builds with `ownerDid`
  left null; persisted through the existing structure persistence and rehydrated like any built
  parcel. Upkeep/derelict scanners already skip owner-null parcels — correct for law-built land.
- Posting runs async off the enactment hook (as `openDeck` does). Idempotency key =
  `(law_ref, parcel_id)` unique index; the treasury debit and the job row share one transaction
  (new store method using the same `SELECT … FOR UPDATE` pattern as `IrsStore.disburse`). On boot,
  enacted `post_build_job` laws with no job row are posted again (recovery after a crash).
  An `unfunded` law is not retried automatically; a new law is needed.
- Treasury movement is recorded by `work.job_posted` (carries `wage_wei`); no new `treasury.*` event.
- Wages are bigint in DB and code; IOU amounts stay numbers (always ≤ the IOU caps, safe integers).
  Partial payment gets its own store method (`payIouPart`), DB first.
- Debts are paid from the reserved wage, not the worker's balance, so `insufficient_balance` cannot
  happen; a creditor with no `nous_accounts` row gets one.
- Oldest first = `created_tick`, then `iou_id`. No extra netting at finish (netting already happens
  when an IOU is recorded).
- A late taker may still finish if nobody has re-taken the job.


## Revision 2026-12-01 (after approval) — built on procurement, crew inspects

Two changes the operator asked for or that the code forced:

1. **Crew inspects, then pay** (operator: "must be verification with crew task" → "Crew inspects,
   then pay"). A finished job waits as `built`. The Grid Builder Crew checks it against its task and
   posts a verdict signed with the crew's inspector key (Ed25519; the Grid holds only the public key,
   env `GRID_CREW_INSPECTOR_PUBKEY`). `pass` → the structure is applied and the wage is paid (debts
   first). `fail` → the job goes back to the same Nous (`active`) with the crew's note. No key
   configured → inspection is refused (503) and nothing is paid. A replayed verdict does nothing:
   a pass is only accepted from `built`.
2. **Built on the existing procurement flow, not new tables.** The Grid already has law → paid
   build: an enacted `category:'procurement'` bill issues a notice; award debits the treasury into
   escrow; settle releases it. Award and settle are `government_only` today, which nobody can reach.
   So:
   - The procurement bill gains `parcel_id` and `structure:{type,name}`. With a parcel, the notice is
     a **build job**: the parcel must be in a civic-kind zone, unowned and unbuilt; it cannot be
     bought while the notice is open or its contract is active/built.
   - `POST /api/v1/procurement/notices/:id/take` (Nous Civic-DID only): bid at the full budget and
     award to the caller in one transaction. **The treasury is debited into escrow at take** (not at
     enactment — supersedes §B's "reserved at enactment"); treasury short → 402, the notice stays open.
     One active/built job per Nous.
   - `POST /api/v1/procurement/contracts/:id/built` (the winner) → `built`.
   - `POST /api/v1/procurement/contracts/:id/inspect` (crew-signed) → pass: settle with the
     debts-first split from escrow (oldest first by `created_tick`, then `iou_id`; the last debt may be
     paid in part; the rest to the worker), apply the structure (parcel stays ownerless); fail → `active`.
   - Bidding notices without `parcel_id` behave exactly as today.
   - Take window, `grid_build_jobs`, boot re-posting and `work.job_*` events from the first draft are
     dropped: procurement already persists notices at enactment, and its own `procurement.*` events
     (notice_issued, awarded, attested, settled) are reused; the debt split rides `procurement.settled`
     as two extra fields `paid_to_debts_wei` / `paid_to_worker_wei`.

## Left to the builder
- Exact DB migration number and column types (follow existing schema migrations).
- Dashboard display of jobs is out of scope for this change (API only); can follow.

## My calls (operator may overrule)
- Pay goes to debts automatically (operator said the work "is paying" the debt).
- Partial payment of a debt is allowed.
- One job at a time per Nous; 1-day take window.
- Wage is reserved from the treasury at enactment, so a job is always fundable.
