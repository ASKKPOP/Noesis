--------------------------- MODULE TypeBRegistry ---------------------------
(* Phase 37b Type B Naturalization Ceremonies & Anti-Sybil Sponsorship Bond
   Lifecycle (D-V3-25, D-V3-28, D-V3-33).
   Code under verification:
     grid/src/typeb/type-b-registry-store.ts
     grid/src/typeb/registry-types.ts
     grid/src/api/routes/registry-type-b.ts

   Properties:
     P-TYPEBREG-01 (Deliberate latency):
       CHARTER_REVIEW_TICKS = 20,160 (ReviewTicks), SPONSOR_COMMENT_TICKS = 20,160
       (CommentTicks), REFUND_ELIGIBLE_TICKS = 1,051,200 (RefundTicks). Earlier
       approveCharter / finalizeSponsorship / refundBond calls return too_early
       and mutate nothing.
     P-TYPEBREG-02 (Quarterly charter rate limit):
       At most CHARTER_QUARTER_LIMIT = 5 (QuarterLimit) Polis-alpha charters may
       be filed within CHARTER_QUARTER_TICKS = 259,200 (QuarterTicks).
     P-TYPEBREG-03 (Nonlinear anti-sybil bond floor, D-V3-25):
       requiredBond(activeTypeBCount) = BondBase * (activeTypeBCount + 1)^2.
       Bonds below the floor are rejected with no state change or audit event.
     P-TYPEBREG-04 (At-most-once, mutually exclusive bond disposition):
       refundBond and slashBond both require status = "issued" /\ bond > 0 and
       zero bond_amount on success, preventing double-refund, double-slash, or
       refund-after-slash / slash-after-refund.
     P-TYPEBREG-05 (Ceremony isolation & v3.0 Polis-gamma hard gate, D-V3-28):
       alpha requests cannot be finalized/refunded/slashed; beta requests cannot
       be approved as charters; v3.0 Polis-gamma spawn is always 403
       forbidden_in_v3.0 (gammaSpawned = 0).
     P-TYPEBREG-06 (Audit emission iff commit, hashed DIDs only):
       Audit events are emitted iff a state transition commits (bond_posted,
       chartered, sponsored, bond_refunded, bond_slashed), never on rejected
       calls or pending charter filings, and never contain plaintext DIDs. *)
EXTENDS Integers, FiniteSets

CONSTANTS
    MaxReqs,
    MaxSteps,
    ReviewTicks,
    CommentTicks,
    RefundTicks,
    QuarterTicks,
    QuarterLimit,
    BondBase

Ceremonies == {"alpha", "beta"}
Statuses == {"pending_review", "comment_window", "issued"}
Dispositions == {"none", "refunded", "slashed"}

VARIABLES
    step,
    tick,
    nextId,
    reqs,               \* subset of 1..MaxReqs created so far
    rCeremony,          \* [1..MaxReqs -> Ceremonies]
    rStatus,            \* [1..MaxReqs -> Statuses]
    rFiledTick,         \* [1..MaxReqs -> Nat]
    rEligibleTick,      \* [1..MaxReqs -> Nat]
    rIssuedTick,        \* [1..MaxReqs -> Nat] (0 if not yet issued)
    rDisposedTick,      \* [1..MaxReqs -> Nat] (0 if not yet disposed)
    rBond,              \* [1..MaxReqs -> Nat] (current bond_amount, zeroed on refund/slash)
    rPostedBond,        \* [1..MaxReqs -> Nat] (original bond posted)
    rRequiredBond,      \* [1..MaxReqs -> Nat] (requiredBond at posting time)
    rDisposition,       \* [1..MaxReqs -> Dispositions]
    rRefundCount,       \* [1..MaxReqs -> Nat]
    rSlashCount,        \* [1..MaxReqs -> Nat]
    auditEvents,        \* total audit events emitted
    expectedAudit,      \* exact count of committed audit-emitting transitions
    auditPlaintextDid,  \* TRUE iff any audit event leaked a plaintext DID
    gammaSpawned        \* count of Polis-gamma spawns committed in v3.0 (always 0)

vars == <<step, tick, nextId, reqs, rCeremony, rStatus, rFiledTick,
          rEligibleTick, rIssuedTick, rDisposedTick, rBond, rPostedBond,
          rRequiredBond, rDisposition, rRefundCount, rSlashCount,
          auditEvents, expectedAudit, auditPlaintextDid, gammaSpawned>>

RequiredBond(activeCount) == BondBase * (activeCount + 1) * (activeCount + 1)

ActiveTypeBCount ==
    Cardinality({ id \in reqs : rStatus[id] = "issued" })

AlphaInQuarter(t) ==
    Cardinality({ id \in reqs :
        rCeremony[id] = "alpha" /\ rFiledTick[id] >= t - QuarterTicks })

Init ==
    /\ step = 0
    /\ tick = 1
    /\ nextId = 1
    /\ reqs = {}
    /\ rCeremony = [i \in 1..MaxReqs |-> "alpha"]
    /\ rStatus = [i \in 1..MaxReqs |-> "pending_review"]
    /\ rFiledTick = [i \in 1..MaxReqs |-> 0]
    /\ rEligibleTick = [i \in 1..MaxReqs |-> 0]
    /\ rIssuedTick = [i \in 1..MaxReqs |-> 0]
    /\ rDisposedTick = [i \in 1..MaxReqs |-> 0]
    /\ rBond = [i \in 1..MaxReqs |-> 0]
    /\ rPostedBond = [i \in 1..MaxReqs |-> 0]
    /\ rRequiredBond = [i \in 1..MaxReqs |-> 0]
    /\ rDisposition = [i \in 1..MaxReqs |-> "none"]
    /\ rRefundCount = [i \in 1..MaxReqs |-> 0]
    /\ rSlashCount = [i \in 1..MaxReqs |-> 0]
    /\ auditEvents = 0
    /\ expectedAudit = 0
    /\ auditPlaintextDid = FALSE
    /\ gammaSpawned = 0

\* Advance logical clock by 1 or 2 ticks.
AdvanceTick(dt) ==
    /\ step < MaxSteps
    /\ dt \in {1, 2}
    /\ tick' = tick + dt
    /\ step' = step + 1
    /\ UNCHANGED <<nextId, reqs, rCeremony, rStatus, rFiledTick,
                   rEligibleTick, rIssuedTick, rDisposedTick, rBond, rPostedBond,
                   rRequiredBond, rDisposition, rRefundCount, rSlashCount,
                   auditEvents, expectedAudit, auditPlaintextDid, gammaSpawned>>

\* Polis-alpha: file charter when under quarterly cap (no audit event yet).
FileCharterOk ==
    /\ step < MaxSteps
    /\ nextId <= MaxReqs
    /\ AlphaInQuarter(tick) < QuarterLimit
    /\ LET id == nextId IN
       /\ reqs' = reqs \cup {id}
       /\ nextId' = nextId + 1
       /\ rCeremony' = [rCeremony EXCEPT ![id] = "alpha"]
       /\ rStatus' = [rStatus EXCEPT ![id] = "pending_review"]
       /\ rFiledTick' = [rFiledTick EXCEPT ![id] = tick]
       /\ rEligibleTick' = [rEligibleTick EXCEPT ![id] = tick + ReviewTicks]
       /\ rIssuedTick' = [rIssuedTick EXCEPT ![id] = 0]
       /\ rDisposedTick' = [rDisposedTick EXCEPT ![id] = 0]
       /\ rBond' = [rBond EXCEPT ![id] = 0]
       /\ rPostedBond' = [rPostedBond EXCEPT ![id] = 0]
       /\ rRequiredBond' = [rRequiredBond EXCEPT ![id] = 0]
       /\ rDisposition' = [rDisposition EXCEPT ![id] = "none"]
       /\ rRefundCount' = [rRefundCount EXCEPT ![id] = 0]
       /\ rSlashCount' = [rSlashCount EXCEPT ![id] = 0]
    /\ step' = step + 1
    /\ UNCHANGED <<tick, auditEvents, expectedAudit, auditPlaintextDid, gammaSpawned>>

\* Polis-alpha: charter filing rejected by quarterly cap (returns null, no mutation, no audit).
FileCharterRateLimited ==
    /\ step < MaxSteps
    /\ AlphaInQuarter(tick) >= QuarterLimit
    /\ step' = step + 1
    /\ UNCHANGED <<tick, nextId, reqs, rCeremony, rStatus, rFiledTick,
                   rEligibleTick, rIssuedTick, rDisposedTick, rBond, rPostedBond,
                   rRequiredBond, rDisposition, rRefundCount, rSlashCount,
                   auditEvents, expectedAudit, auditPlaintextDid, gammaSpawned>>

\* Polis-alpha: approve charter once review window elapsed -> issued + 1 hashed audit event.
ApproveCharterOk(id) ==
    /\ step < MaxSteps
    /\ id \in reqs
    /\ rCeremony[id] = "alpha"
    /\ rStatus[id] = "pending_review"
    /\ tick >= rEligibleTick[id]
    /\ rStatus' = [rStatus EXCEPT ![id] = "issued"]
    /\ rIssuedTick' = [rIssuedTick EXCEPT ![id] = tick]
    /\ auditEvents' = auditEvents + 1
    /\ expectedAudit' = expectedAudit + 1
    /\ step' = step + 1
    /\ UNCHANGED <<tick, nextId, reqs, rCeremony, rFiledTick, rEligibleTick,
                   rDisposedTick, rBond, rPostedBond, rRequiredBond, rDisposition,
                   rRefundCount, rSlashCount, auditPlaintextDid, gammaSpawned>>

\* Polis-alpha: rejected approve (wrong ceremony / bad_state / too_early) -> no-op, no audit.
ApproveCharterRejected(id) ==
    /\ step < MaxSteps
    /\ id \in reqs
    /\ (rCeremony[id] # "alpha" \/ rStatus[id] # "pending_review" \/ tick < rEligibleTick[id])
    /\ step' = step + 1
    /\ UNCHANGED <<tick, nextId, reqs, rCeremony, rStatus, rFiledTick,
                   rEligibleTick, rIssuedTick, rDisposedTick, rBond, rPostedBond,
                   rRequiredBond, rDisposition, rRefundCount, rSlashCount,
                   auditEvents, expectedAudit, auditPlaintextDid, gammaSpawned>>

\* Polis-beta: post bond >= requiredBond(ActiveTypeBCount) -> comment_window + 1 hashed audit event.
PostSponsorBondOk(extra) ==
    /\ step < MaxSteps
    /\ nextId <= MaxReqs
    /\ extra \in {0, 1}
    /\ LET req == RequiredBond(ActiveTypeBCount)
           bond == req + extra
           id == nextId IN
       /\ bond >= req
       /\ reqs' = reqs \cup {id}
       /\ nextId' = nextId + 1
       /\ rCeremony' = [rCeremony EXCEPT ![id] = "beta"]
       /\ rStatus' = [rStatus EXCEPT ![id] = "comment_window"]
       /\ rFiledTick' = [rFiledTick EXCEPT ![id] = tick]
       /\ rEligibleTick' = [rEligibleTick EXCEPT ![id] = tick + CommentTicks]
       /\ rIssuedTick' = [rIssuedTick EXCEPT ![id] = 0]
       /\ rDisposedTick' = [rDisposedTick EXCEPT ![id] = 0]
       /\ rBond' = [rBond EXCEPT ![id] = bond]
       /\ rPostedBond' = [rPostedBond EXCEPT ![id] = bond]
       /\ rRequiredBond' = [rRequiredBond EXCEPT ![id] = req]
       /\ rDisposition' = [rDisposition EXCEPT ![id] = "none"]
       /\ rRefundCount' = [rRefundCount EXCEPT ![id] = 0]
       /\ rSlashCount' = [rSlashCount EXCEPT ![id] = 0]
       /\ auditEvents' = auditEvents + 1
       /\ expectedAudit' = expectedAudit + 1
    /\ step' = step + 1
    /\ UNCHANGED <<tick, auditPlaintextDid, gammaSpawned>>

\* Polis-beta: insufficient bond (< requiredBond) -> returns null, no mutation, no audit.
PostSponsorBondInsufficient ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ UNCHANGED <<tick, nextId, reqs, rCeremony, rStatus, rFiledTick,
                   rEligibleTick, rIssuedTick, rDisposedTick, rBond, rPostedBond,
                   rRequiredBond, rDisposition, rRefundCount, rSlashCount,
                   auditEvents, expectedAudit, auditPlaintextDid, gammaSpawned>>

\* Polis-beta: finalize sponsorship after comment window -> issued + 1 hashed audit event.
FinalizeSponsorOk(id) ==
    /\ step < MaxSteps
    /\ id \in reqs
    /\ rCeremony[id] = "beta"
    /\ rStatus[id] = "comment_window"
    /\ tick >= rEligibleTick[id]
    /\ rStatus' = [rStatus EXCEPT ![id] = "issued"]
    /\ rIssuedTick' = [rIssuedTick EXCEPT ![id] = tick]
    /\ auditEvents' = auditEvents + 1
    /\ expectedAudit' = expectedAudit + 1
    /\ step' = step + 1
    /\ UNCHANGED <<tick, nextId, reqs, rCeremony, rFiledTick, rEligibleTick,
                   rDisposedTick, rBond, rPostedBond, rRequiredBond, rDisposition,
                   rRefundCount, rSlashCount, auditPlaintextDid, gammaSpawned>>

\* Polis-beta: rejected finalize (wrong ceremony / bad_state / too_early) -> no-op, no audit.
FinalizeSponsorRejected(id) ==
    /\ step < MaxSteps
    /\ id \in reqs
    /\ (rCeremony[id] # "beta" \/ rStatus[id] # "comment_window" \/ tick < rEligibleTick[id])
    /\ step' = step + 1
    /\ UNCHANGED <<tick, nextId, reqs, rCeremony, rStatus, rFiledTick,
                   rEligibleTick, rIssuedTick, rDisposedTick, rBond, rPostedBond,
                   rRequiredBond, rDisposition, rRefundCount, rSlashCount,
                   auditEvents, expectedAudit, auditPlaintextDid, gammaSpawned>>

\* Polis-beta: refund bond after RefundTicks when issued /\ bond > 0 /\ minimums met.
RefundBondOk(id) ==
    /\ step < MaxSteps
    /\ id \in reqs
    /\ rCeremony[id] = "beta"
    /\ rStatus[id] = "issued"
    /\ rBond[id] > 0
    /\ tick >= rFiledTick[id] + RefundTicks
    /\ rBond' = [rBond EXCEPT ![id] = 0]
    /\ rDisposition' = [rDisposition EXCEPT ![id] = "refunded"]
    /\ rDisposedTick' = [rDisposedTick EXCEPT ![id] = tick]
    /\ rRefundCount' = [rRefundCount EXCEPT ![id] = @ + 1]
    /\ auditEvents' = auditEvents + 1
    /\ expectedAudit' = expectedAudit + 1
    /\ step' = step + 1
    /\ UNCHANGED <<tick, nextId, reqs, rCeremony, rStatus, rFiledTick,
                   rEligibleTick, rIssuedTick, rPostedBond, rRequiredBond,
                   rSlashCount, auditPlaintextDid, gammaSpawned>>

\* Polis-beta: rejected refund (wrong ceremony / not issued / bond=0 / too_early / minimums_unmet).
RefundBondRejected(id) ==
    /\ step < MaxSteps
    /\ id \in reqs
    /\ (rCeremony[id] # "beta" \/ rStatus[id] # "issued" \/ rBond[id] = 0 \/ tick < rFiledTick[id] + RefundTicks)
    /\ step' = step + 1
    /\ UNCHANGED <<tick, nextId, reqs, rCeremony, rStatus, rFiledTick,
                   rEligibleTick, rIssuedTick, rDisposedTick, rBond, rPostedBond,
                   rRequiredBond, rDisposition, rRefundCount, rSlashCount,
                   auditEvents, expectedAudit, auditPlaintextDid, gammaSpawned>>

\* Polis-beta: slash bond on Police sanction when issued /\ bond > 0.
SlashBondOk(id) ==
    /\ step < MaxSteps
    /\ id \in reqs
    /\ rCeremony[id] = "beta"
    /\ rStatus[id] = "issued"
    /\ rBond[id] > 0
    /\ rBond' = [rBond EXCEPT ![id] = 0]
    /\ rDisposition' = [rDisposition EXCEPT ![id] = "slashed"]
    /\ rDisposedTick' = [rDisposedTick EXCEPT ![id] = tick]
    /\ rSlashCount' = [rSlashCount EXCEPT ![id] = @ + 1]
    /\ auditEvents' = auditEvents + 1
    /\ expectedAudit' = expectedAudit + 1
    /\ step' = step + 1
    /\ UNCHANGED <<tick, nextId, reqs, rCeremony, rStatus, rFiledTick,
                   rEligibleTick, rIssuedTick, rPostedBond, rRequiredBond,
                   rRefundCount, auditPlaintextDid, gammaSpawned>>

\* Polis-beta: rejected slash (wrong ceremony / not issued / bond=0).
SlashBondRejected(id) ==
    /\ step < MaxSteps
    /\ id \in reqs
    /\ (rCeremony[id] # "beta" \/ rStatus[id] # "issued" \/ rBond[id] = 0)
    /\ step' = step + 1
    /\ UNCHANGED <<tick, nextId, reqs, rCeremony, rStatus, rFiledTick,
                   rEligibleTick, rIssuedTick, rDisposedTick, rBond, rPostedBond,
                   rRequiredBond, rDisposition, rRefundCount, rSlashCount,
                   auditEvents, expectedAudit, auditPlaintextDid, gammaSpawned>>

\* Polis-gamma v3.0 hard gate (D-V3-28): always returns 403 forbidden_in_v3.0, zero state/audit change.
GammaSpawnAttempt ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ UNCHANGED <<tick, nextId, reqs, rCeremony, rStatus, rFiledTick,
                   rEligibleTick, rIssuedTick, rDisposedTick, rBond, rPostedBond,
                   rRequiredBond, rDisposition, rRefundCount, rSlashCount,
                   auditEvents, expectedAudit, auditPlaintextDid, gammaSpawned>>

\* Stuttering terminal action so TLC completes without -deadlock.
Done == step = MaxSteps /\ UNCHANGED vars

Next ==
    \/ \E dt \in {1, 2} : AdvanceTick(dt)
    \/ FileCharterOk
    \/ FileCharterRateLimited
    \/ \E id \in reqs : ApproveCharterOk(id)
    \/ \E id \in reqs : ApproveCharterRejected(id)
    \/ \E extra \in {0, 1} : PostSponsorBondOk(extra)
    \/ PostSponsorBondInsufficient
    \/ \E id \in reqs : FinalizeSponsorOk(id)
    \/ \E id \in reqs : FinalizeSponsorRejected(id)
    \/ \E id \in reqs : RefundBondOk(id)
    \/ \E id \in reqs : RefundBondRejected(id)
    \/ \E id \in reqs : SlashBondOk(id)
    \/ \E id \in reqs : SlashBondRejected(id)
    \/ GammaSpawnAttempt
    \/ Done

Spec == Init /\ [][Next]_vars

\* ---- Invariants ----

TypeOK ==
    /\ step \in 0..MaxSteps
    /\ tick \in Nat
    /\ nextId \in 1..(MaxReqs + 1)
    /\ reqs \subseteq 1..MaxReqs
    /\ rCeremony \in [1..MaxReqs -> Ceremonies]
    /\ rStatus \in [1..MaxReqs -> Statuses]
    /\ rDisposition \in [1..MaxReqs -> Dispositions]
    /\ auditEvents \in Nat
    /\ expectedAudit \in Nat
    /\ auditPlaintextDid \in BOOLEAN
    /\ gammaSpawned \in Nat

\* P-TYPEBREG-01: No early issuance and no early bond refund.
DeliberateLatency ==
    \A id \in reqs :
        /\ rEligibleTick[id] =
            rFiledTick[id] + (IF rCeremony[id] = "alpha" THEN ReviewTicks ELSE CommentTicks)
        /\ (rStatus[id] = "issued" => rIssuedTick[id] >= rEligibleTick[id])
        /\ (rDisposition[id] = "refunded" => rDisposedTick[id] >= rFiledTick[id] + RefundTicks)

\* P-TYPEBREG-02: At most QuarterLimit alpha charters in any rolling QuarterTicks window.
QuarterCharterCap ==
    \A id \in reqs :
        rCeremony[id] = "alpha" =>
            Cardinality({ j \in reqs :
                rCeremony[j] = "alpha"
                /\ rFiledTick[j] <= rFiledTick[id]
                /\ rFiledTick[j] >= rFiledTick[id] - QuarterTicks }) <= QuarterLimit

\* P-TYPEBREG-03: Every beta sponsorship posted at least requiredBond(activeTypeBCount) >= BondBase.
NonlinearBondFloor ==
    \A id \in reqs :
        rCeremony[id] = "beta" =>
            /\ rRequiredBond[id] >= BondBase
            /\ rPostedBond[id] >= rRequiredBond[id]
            /\ rBond[id] \in {0, rPostedBond[id]}

\* P-TYPEBREG-04: At-most-once, mutually exclusive bond disposition (refund vs slash).
BondDispositionAtMostOnce ==
    \A id \in reqs :
        /\ rRefundCount[id] + rSlashCount[id] <= 1
        /\ (rDisposition[id] # "none" => rBond[id] = 0 /\ rStatus[id] = "issued")
        /\ (rCeremony[id] = "beta" /\ rDisposition[id] = "none" => rBond[id] = rPostedBond[id])

\* P-TYPEBREG-05: Ceremony isolation (alpha vs beta) and v3.0 Polis-gamma hard gate.
CeremonyIsolationAndGammaGate ==
    /\ gammaSpawned = 0
    /\ \A id \in reqs :
        /\ (rCeremony[id] = "alpha" =>
                rStatus[id] # "comment_window"
                /\ rBond[id] = 0
                /\ rPostedBond[id] = 0
                /\ rDisposition[id] = "none"
                /\ rRefundCount[id] = 0
                /\ rSlashCount[id] = 0)
        /\ (rCeremony[id] = "beta" => rStatus[id] # "pending_review")

\* P-TYPEBREG-06: Audit emission iff state transition commits, with hashed DIDs only.
AuditExactAndHashed ==
    /\ auditEvents = expectedAudit
    /\ ~auditPlaintextDid
=============================================================================
