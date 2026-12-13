---- MODULE GridApproval ----
(*
 * Phase 53 Portal Grid Approval Workflow (P-GRIDAPP-01..03).
 *
 * Models GridApprovalStore (`grid/src/portal-workflows/grid-approval-store.ts`)
 * and `POST /portal/api/v1/grid/*` (`grid/src/api/routes/portal-grid-approval.ts`):
 *   - Request filing with duplicate request_id refusal (no overwrite, no audit).
 *   - Concurrent reviewer-panel decisions serialized via transaction lock
 *     (SELECT ... FOR UPDATE + guarded UPDATE WHERE status = 'pending_review').
 *   - Rolling-quarter approval cap (<= QuarterLimit in [tick - QuarterTicks, tick]).
 *   - Strictly post-commit 1:1 audit correspondence (zero audit on refusal/rollback).
 *)
EXTENDS Integers, FiniteSets

CONSTANTS
    Requests,       \* Set of request IDs, e.g. {1, 2, 3}
    Reviewers,      \* Set of concurrent reviewer workers, e.g. {1, 2}
    QuarterTicks,   \* Rolling quarter length (abstracted from 259200)
    QuarterLimit,   \* Max approvals per rolling quarter (= 2)
    MaxTick,        \* Max simulated tick
    MaxSteps        \* Bound on exploration depth

VARIABLES
    status,         \* [Requests -> {"none", "pending_review", "approved", "rejected"}]
    decidedTick,    \* [Requests -> (-1)..MaxTick] (-1 when undecided)
    tick,           \* Current monotonic Grid tick (0..MaxTick)
    txHolder,       \* 0 (unlocked) or w \in Reviewers holding the decision tx lock
    txTarget,       \* 0 or r \in Requests locked by txHolder
    auditReq,       \* Count of portal.grid_creation_requested events emitted
    auditApp,       \* Count of portal.grid_creation_approved events emitted
    auditRej,       \* Count of portal.grid_creation_rejected events emitted
    step            \* Step counter (0..MaxSteps)

vars == <<status, decidedTick, tick, txHolder, txTarget, auditReq, auditApp, auditRej, step>>

ApprovalsInQuarter(t) ==
    Cardinality({r \in Requests : status[r] = "approved" /\ decidedTick[r] >= t - QuarterTicks /\ decidedTick[r] <= t})

TypeOK ==
    /\ status \in [Requests -> {"none", "pending_review", "approved", "rejected"}]
    /\ decidedTick \in [Requests -> (-1)..MaxTick]
    /\ tick \in 0..MaxTick
    /\ txHolder \in ({0} \cup Reviewers)
    /\ txTarget \in ({0} \cup Requests)
    /\ (txHolder = 0) <=> (txTarget = 0)
    /\ auditReq \in 0..Cardinality(Requests)
    /\ auditApp \in 0..Cardinality(Requests)
    /\ auditRej \in 0..Cardinality(Requests)
    /\ step \in 0..MaxSteps

Init ==
    /\ status = [r \in Requests |-> "none"]
    /\ decidedTick = [r \in Requests |-> -1]
    /\ tick = 0
    /\ txHolder = 0
    /\ txTarget = 0
    /\ auditReq = 0
    /\ auditApp = 0
    /\ auditRej = 0
    /\ step = 0

\* File a new Grid-creation request (INSERT IGNORE succeeds -> 1 requested audit event).
FileRequest(r) ==
    /\ step < MaxSteps
    /\ status[r] = "none"
    /\ status' = [status EXCEPT ![r] = "pending_review"]
    /\ auditReq' = auditReq + 1
    /\ step' = step + 1
    /\ UNCHANGED <<decidedTick, tick, txHolder, txTarget, auditApp, auditRej>>

\* Duplicate request_id collision: refused cleanly with zero state mutation and zero audit.
DuplicateRequestRefused(r) ==
    /\ step < MaxSteps
    /\ status[r] /= "none"
    /\ step' = step + 1
    /\ UNCHANGED <<status, decidedTick, tick, txHolder, txTarget, auditReq, auditApp, auditRej>>

\* Non-government caller refused at HTTP route (403) before DB or audit.
NonGovRefused ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ UNCHANGED <<status, decidedTick, tick, txHolder, txTarget, auditReq, auditApp, auditRej>>

\* Reviewer w begins a serialized transaction (BEGIN + SELECT ... FOR UPDATE on r).
BeginDecisionTx(w, r) ==
    /\ step < MaxSteps
    /\ txHolder = 0
    /\ txHolder' = w
    /\ txTarget' = r
    /\ step' = step + 1
    /\ UNCHANGED <<status, decidedTick, tick, auditReq, auditApp, auditRej>>

\* Reviewer w commits an approval iff pending_review AND rolling-quarter count < QuarterLimit.
CommitApprove(w) ==
    /\ step < MaxSteps
    /\ txHolder = w
    /\ status[txTarget] = "pending_review"
    /\ ApprovalsInQuarter(tick) < QuarterLimit
    /\ status' = [status EXCEPT ![txTarget] = "approved"]
    /\ decidedTick' = [decidedTick EXCEPT ![txTarget] = tick]
    /\ txHolder' = 0
    /\ txTarget' = 0
    /\ auditApp' = auditApp + 1
    /\ step' = step + 1
    /\ UNCHANGED <<tick, auditReq, auditRej>>

\* Reviewer w commits a rejection iff pending_review.
CommitReject(w) ==
    /\ step < MaxSteps
    /\ txHolder = w
    /\ status[txTarget] = "pending_review"
    /\ status' = [status EXCEPT ![txTarget] = "rejected"]
    /\ decidedTick' = [decidedTick EXCEPT ![txTarget] = tick]
    /\ txHolder' = 0
    /\ txTarget' = 0
    /\ auditRej' = auditRej + 1
    /\ step' = step + 1
    /\ UNCHANGED <<tick, auditReq, auditApp>>

\* Reviewer w rolls back on refusal (not_found, bad_state, or quarter_limit) with zero audit.
RollbackRefusal(w) ==
    /\ step < MaxSteps
    /\ txHolder = w
    /\ (status[txTarget] /= "pending_review" \/ ApprovalsInQuarter(tick) >= QuarterLimit)
    /\ txHolder' = 0
    /\ txTarget' = 0
    /\ step' = step + 1
    /\ UNCHANGED <<status, decidedTick, tick, auditReq, auditApp, auditRej>>

\* Monotonic Grid tick advances (only when no decision transaction is mid-flight).
AdvanceTick ==
    /\ step < MaxSteps
    /\ txHolder = 0
    /\ tick < MaxTick
    /\ tick' = tick + 1
    /\ step' = step + 1
    /\ UNCHANGED <<status, decidedTick, txHolder, txTarget, auditReq, auditApp, auditRej>>

\* Stuttering termination at MaxSteps so TLC passes without -deadlock.
Done ==
    /\ step = MaxSteps
    /\ UNCHANGED vars

Next ==
    \/ \E r \in Requests : FileRequest(r)
    \/ \E r \in Requests : DuplicateRequestRefused(r)
    \/ NonGovRefused
    \/ \E w \in Reviewers, r \in Requests : BeginDecisionTx(w, r)
    \/ \E w \in Reviewers : CommitApprove(w)
    \/ \E w \in Reviewers : CommitReject(w)
    \/ \E w \in Reviewers : RollbackRefusal(w)
    \/ AdvanceTick
    \/ Done

Spec == Init /\ [][Next]_vars

\* P-GRIDAPP-01: At every tick t <= tick, rolling-quarter approvals never exceed QuarterLimit.
P_GRIDAPP_01_QuarterCap ==
    \A t \in 0..tick : ApprovalsInQuarter(t) <= QuarterLimit

\* P-GRIDAPP-02 (state): Decided requests carry a valid decidedTick; undecided carry -1.
P_GRIDAPP_02_TerminalTick ==
    \A r \in Requests :
        /\ (status[r] \in {"approved", "rejected"}) => (decidedTick[r] >= 0 /\ decidedTick[r] <= tick)
        /\ (status[r] \in {"none", "pending_review"}) => (decidedTick[r] = -1)

\* P-GRIDAPP-02 (action): Terminal decisions are immutable (never overwritten).
P_GRIDAPP_02_TerminalImmutable ==
    [][\A r \in Requests :
        (status[r] \in {"approved", "rejected"}) => (status'[r] = status[r] /\ decidedTick'[r] = decidedTick[r])
    ]_vars

\* P-GRIDAPP-03: Strictly post-commit 1:1 audit correspondence.
P_GRIDAPP_03_AuditCorrespondence ==
    /\ auditReq = Cardinality({r \in Requests : status[r] /= "none"})
    /\ auditApp = Cardinality({r \in Requests : status[r] = "approved"})
    /\ auditRej = Cardinality({r \in Requests : status[r] = "rejected"})

====
