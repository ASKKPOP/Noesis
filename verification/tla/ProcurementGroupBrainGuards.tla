---- MODULE ProcurementGroupBrainGuards ----
(*
  P-PROCBID-01, P-GROUP-01, P-BRAINQUOTA-01 — Correctness & security guards:
    1. ProcurementStore.placeBid (grid/src/economy/procurement-store.ts):
       Rejects bids when currentTick > deadline_tick (notice_expired); accepts
       only open notices with currentTick <= deadline_tick.
    2. GroupStore.completeProject / listProjects (grid/src/economy/group-store.ts):
       Enforces grid_name scoping on both reads and writes, enforces status = 'active'
       on completeProject, and checks affectedRows === 1 before emitting audit events.
    3. claimBrainWithinQuota (grid/src/operator/data/operator-brain-store.ts):
       Acquires FOR UPDATE lock inside a single transaction before checking the
       operator's active Brain count against QuotaLimit and setting operator_did,
       eliminating the concurrent TOCTOU quota-exceedance window.
*)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS
    MaxSteps,
    MaxTick,
    NoticeDeadline,
    QuotaLimit

Grids == {"g1", "g2"}
Projects == {"p1", "p2"}
Hashes == {"h1", "h2"}
Operators == {"op1", "op2"}
Brains == {"b1", "b2", "b3"}
Reqs == {"r1", "r2", "r3"}

ProjGrid(p) == IF p = "p1" THEN "g1" ELSE "g2"

VARIABLES
    \* Procurement bid deadline state (P-PROCBID-01)
    tick,
    noticeStatus,
    bids,
    \* Group project state (P-GROUP-01)
    projStatus,
    projHash,
    projAuditCount,
    \* Concurrent operator brain quota claim state (P-BRAINQUOTA-01)
    brainOwner,
    opLock,
    reqState,
    reqOp,
    reqBrain,
    \* Bounded step counter
    step

procVars == <<tick, noticeStatus, bids>>
groupVars == <<projStatus, projHash, projAuditCount>>
brainVars == <<brainOwner, opLock, reqState, reqOp, reqBrain>>
vars == <<tick, noticeStatus, bids, projStatus, projHash, projAuditCount, brainOwner, opLock, reqState, reqOp, reqBrain, step>>

TypeOK ==
    /\ tick \in 0..MaxTick
    /\ noticeStatus \in {"open", "closed"}
    /\ projStatus \in [Projects -> {"active", "completed", "abandoned"}]
    /\ projHash \in [Projects -> {"none"} \cup Hashes]
    /\ projAuditCount \in [Projects -> 0..MaxSteps]
    /\ brainOwner \in [Brains -> Operators \cup {"none"}]
    /\ opLock \in [Operators -> Reqs \cup {"none"}]
    /\ reqState \in [Reqs -> {"idle", "locked", "done"}]
    /\ reqOp \in [Reqs -> Operators]
    /\ reqBrain \in [Reqs -> Brains]
    /\ step \in 0..MaxSteps

Init ==
    /\ tick = 0
    /\ noticeStatus = "open"
    /\ bids = <<>>
    /\ projStatus = [p \in Projects |-> "active"]
    /\ projHash = [p \in Projects |-> "none"]
    /\ projAuditCount = [p \in Projects |-> 0]
    /\ brainOwner = [b \in Brains |-> "none"]
    /\ opLock = [op \in Operators |-> "none"]
    /\ reqState = [r \in Reqs |-> "idle"]
    /\ reqOp = [r \in Reqs |-> "op1"]
    /\ reqBrain = [r \in Reqs |-> "b1"]
    /\ step = 0

\* ── Leg 1: Procurement bid deadline guard (P-PROCBID-01) ───────────────────

TickAdvance ==
    /\ step < MaxSteps
    /\ tick < MaxTick
    /\ tick' = tick + 1
    /\ UNCHANGED <<noticeStatus, bids, groupVars, brainVars>>
    /\ step' = step + 1

CloseNotice ==
    /\ step < MaxSteps
    /\ noticeStatus = "open"
    /\ noticeStatus' = "closed"
    /\ UNCHANGED <<tick, bids, groupVars, brainVars>>
    /\ step' = step + 1

PlaceBidAccept ==
    /\ step < MaxSteps
    /\ noticeStatus = "open"
    /\ tick <= NoticeDeadline
    /\ bids' = Append(bids, tick)
    /\ UNCHANGED <<tick, noticeStatus, groupVars, brainVars>>
    /\ step' = step + 1

PlaceBidReject ==
    /\ step < MaxSteps
    /\ (noticeStatus /= "open" \/ tick > NoticeDeadline)
    /\ UNCHANGED <<procVars, groupVars, brainVars>>
    /\ step' = step + 1

\* ── Leg 2: Group project cross-grid & single-completion guard (P-GROUP-01) ─

CompleteProjectAccept(g, p, h) ==
    /\ step < MaxSteps
    /\ g \in Grids /\ p \in Projects /\ h \in Hashes
    /\ g = ProjGrid(p)
    /\ projStatus[p] = "active"
    /\ projStatus' = [projStatus EXCEPT ![p] = "completed"]
    /\ projHash' = [projHash EXCEPT ![p] = h]
    /\ projAuditCount' = [projAuditCount EXCEPT ![p] = @ + 1]
    /\ UNCHANGED <<procVars, brainVars>>
    /\ step' = step + 1

CompleteProjectReject(g, p, h) ==
    /\ step < MaxSteps
    /\ g \in Grids /\ p \in Projects /\ h \in Hashes
    /\ (g /= ProjGrid(p) \/ projStatus[p] /= "active")
    /\ UNCHANGED <<procVars, groupVars, brainVars>>
    /\ step' = step + 1

AbandonProject(p) ==
    /\ step < MaxSteps
    /\ p \in Projects
    /\ projStatus[p] = "active"
    /\ projStatus' = [projStatus EXCEPT ![p] = "abandoned"]
    /\ UNCHANGED <<procVars, projHash, projAuditCount, brainVars>>
    /\ step' = step + 1

\* ── Leg 3: Transactional operator brain quota guard (P-BRAINQUOTA-01) ──────

BeginClaimLock(r, op, b) ==
    /\ step < MaxSteps
    /\ r \in Reqs /\ op \in Operators /\ b \in Brains
    /\ reqState[r] = "idle"
    /\ opLock[op] = "none"
    /\ opLock' = [opLock EXCEPT ![op] = r]
    /\ reqState' = [reqState EXCEPT ![r] = "locked"]
    /\ reqOp' = [reqOp EXCEPT ![r] = op]
    /\ reqBrain' = [reqBrain EXCEPT ![r] = b]
    /\ UNCHANGED <<procVars, groupVars, brainOwner>>
    /\ step' = step + 1

CommitClaim(r) ==
    /\ step < MaxSteps
    /\ r \in Reqs
    /\ reqState[r] = "locked"
    /\ LET op == reqOp[r]
           b  == reqBrain[r]
           cnt == Cardinality({x \in Brains : brainOwner[x] = op})
       IN
        /\ opLock[op] = r
        /\ brainOwner' =
            IF cnt < QuotaLimit /\ brainOwner[b] = "none"
            THEN [brainOwner EXCEPT ![b] = op]
            ELSE brainOwner
        /\ opLock' = [opLock EXCEPT ![op] = "none"]
        /\ reqState' = [reqState EXCEPT ![r] = "done"]
        /\ UNCHANGED <<procVars, groupVars, reqOp, reqBrain>>
        /\ step' = step + 1

Done ==
    /\ step = MaxSteps
    /\ UNCHANGED vars

Next ==
    \/ TickAdvance
    \/ CloseNotice
    \/ PlaceBidAccept
    \/ PlaceBidReject
    \/ \E g \in Grids, p \in Projects, h \in Hashes : CompleteProjectAccept(g, p, h)
    \/ \E g \in Grids, p \in Projects, h \in Hashes : CompleteProjectReject(g, p, h)
    \/ \E p \in Projects : AbandonProject(p)
    \/ \E r \in Reqs, op \in Operators, b \in Brains : BeginClaimLock(r, op, b)
    \/ \E r \in Reqs : CommitClaim(r)
    \/ Done

Spec == Init /\ [][Next]_vars

\* ── Safety Invariants ──────────────────────────────────────────────────────

\* P-PROCBID-01: No accepted bid was ever placed after NoticeDeadline.
NoLateBidAccepted ==
    \A i \in 1..Len(bids) : bids[i] <= NoticeDeadline

\* P-GROUP-01: Every project emits at most one completion audit, iff status = completed.
CompletedAuditAtMostOnce ==
    \A p \in Projects :
        /\ projAuditCount[p] <= 1
        /\ (projAuditCount[p] = 1 <=> projStatus[p] = "completed")

\* P-GROUP-01: A completed project's status and blueprint hash never change.
CompletedImmutable ==
    [][\A p \in Projects : projStatus[p] = "completed" =>
        projStatus'[p] = "completed" /\ projHash'[p] = projHash[p]]_vars

\* P-BRAINQUOTA-01: No operator ever owns more active brains than QuotaLimit.
BrainQuotaNeverExceeded ==
    \A op \in Operators :
        Cardinality({b \in Brains : brainOwner[b] = op}) <= QuotaLimit

\* P-BRAINQUOTA-01: Once a brain is claimed, its owner never changes.
BrainOwnerImmutable ==
    [][\A b \in Brains : brainOwner[b] /= "none" => brainOwner'[b] = brainOwner[b]]_vars

====
