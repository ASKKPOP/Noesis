--------------------------- MODULE HumanApproval ---------------------------
(*
 * O2a / O2b / W — Human-in-the-loop approval gate (ApprovalStore + approvals routes).
 *
 * Properties:
 *   P-APPROVAL-01: Resolve-once & absorbing terminal states (pending -> approved|rejected|expired).
 *   P-APPROVAL-02: Deadline expiry enforcement inside FOR UPDATE tx (currentTick <= deadline_tick;
 *                  late attempts transition pending -> expired with zero grant/deny audit).
 *   P-APPROVAL-03: Store-level human_did authorization inside FOR UPDATE tx (wrong actor refused
 *                  before any state or expiry transition).
 *   P-APPROVAL-04: Valid creation deadline (deadline_tick > created_tick) & exact audit-status
 *                  correspondence (granted iff approved, denied iff rejected, neither on expired).
 *   P-APPROVAL-05: No self-approval (human_did # nous_did on creation and inside FOR UPDATE
 *                  resolve; a Nous can never create or approve a gate naming itself).
 *
 * Mirrors:
 *   grid/src/economy/approval-store.ts
 *   grid/src/api/routes/approvals.ts
 *)
EXTENDS Naturals

CONSTANTS Approvals, Humans, MaxTick, MaxSteps

Statuses == {"none", "pending", "approved", "rejected", "expired"}
TerminalStatuses == {"approved", "rejected", "expired"}
Ticks == 0..MaxTick
Deadlines == 0..(MaxTick + 1)

VARIABLES
    tick,
    approvals,
    resolvedBy,
    auditRequested,
    auditGranted,
    auditDenied,
    step

vars == <<tick, approvals, resolvedBy, auditRequested, auditGranted, auditDenied, step>>

EmptyRow == [
    exists       |-> FALSE,
    nous         |-> "none",
    human        |-> "none",
    createdTick  |-> 0,
    deadlineTick |-> 0,
    status       |-> "none",
    resolvedTick |-> 0
]

TypeOK ==
    /\ tick \in Ticks
    /\ approvals \in [Approvals -> [
            exists       : BOOLEAN,
            nous         : Humans \cup {"none"},
            human        : Humans \cup {"none"},
            createdTick  : Ticks,
            deadlineTick : Deadlines,
            status       : Statuses,
            resolvedTick : Ticks
       ]]
    /\ resolvedBy \in [Approvals -> Humans \cup {"none"}]
    /\ auditRequested \in [Approvals -> 0..MaxSteps]
    /\ auditGranted \in [Approvals -> 0..MaxSteps]
    /\ auditDenied \in [Approvals -> 0..MaxSteps]
    /\ step \in 0..MaxSteps

Init ==
    /\ tick = 0
    /\ approvals = [a \in Approvals |-> EmptyRow]
    /\ resolvedBy = [a \in Approvals |-> "none"]
    /\ auditRequested = [a \in Approvals |-> 0]
    /\ auditGranted = [a \in Approvals |-> 0]
    /\ auditDenied = [a \in Approvals |-> 0]
    /\ step = 0

\* Nous requests human approval with distinct human # nous and valid deadlineTick > tick.
RequestValid(a, n, h, d) ==
    /\ step < MaxSteps
    /\ ~approvals[a].exists
    /\ h # n
    /\ d > tick
    /\ approvals' = [approvals EXCEPT ![a] = [
            exists       |-> TRUE,
            nous         |-> n,
            human        |-> h,
            createdTick  |-> tick,
            deadlineTick |-> d,
            status       |-> "pending",
            resolvedTick |-> 0
       ]]
    /\ auditRequested' = [auditRequested EXCEPT ![a] = @ + 1]
    /\ step' = step + 1
    /\ UNCHANGED <<tick, resolvedBy, auditGranted, auditDenied>>

\* Invalid request (self-approval h = n OR deadline_tick <= tick) is refused with zero state or audit writes.
RequestInvalid(a, n, h, d) ==
    /\ step < MaxSteps
    /\ ~approvals[a].exists
    /\ (h = n \/ d <= tick)
    /\ step' = step + 1
    /\ UNCHANGED <<tick, approvals, resolvedBy, auditRequested, auditGranted, auditDenied>>

\* Authorized human resolves (approve or reject) inside FOR UPDATE tx.
Resolve(a, actor, target) ==
    /\ step < MaxSteps
    /\ target \in {"approved", "rejected"}
    /\ LET row == approvals[a]
       IN IF ~row.exists \/ row.status # "pending" THEN
              \* approval_not_pending -> rollback, no state or audit change
              /\ step' = step + 1
              /\ UNCHANGED <<tick, approvals, resolvedBy, auditRequested, auditGranted, auditDenied>>
          ELSE IF actor # row.human THEN
              \* not_your_approval -> rollback before deadline check, no state or audit change
              /\ step' = step + 1
              /\ UNCHANGED <<tick, approvals, resolvedBy, auditRequested, auditGranted, auditDenied>>
          ELSE IF row.human = row.nous THEN
              \* cannot_self_approve -> defense-in-depth rollback, no state or audit change
              /\ step' = step + 1
              /\ UNCHANGED <<tick, approvals, resolvedBy, auditRequested, auditGranted, auditDenied>>
          ELSE IF tick > row.deadlineTick THEN
              \* approval_expired -> commit status='expired', no granted/denied audit
              /\ approvals' = [approvals EXCEPT ![a].status = "expired", ![a].resolvedTick = tick]
              /\ resolvedBy' = [resolvedBy EXCEPT ![a] = actor]
              /\ step' = step + 1
              /\ UNCHANGED <<tick, auditRequested, auditGranted, auditDenied>>
          ELSE
              \* within deadline -> commit approved/rejected and emit matching audit event
              /\ approvals' = [approvals EXCEPT ![a].status = target, ![a].resolvedTick = tick]
              /\ resolvedBy' = [resolvedBy EXCEPT ![a] = actor]
              /\ auditGranted' = IF target = "approved"
                                 THEN [auditGranted EXCEPT ![a] = @ + 1]
                                 ELSE auditGranted
              /\ auditDenied' = IF target = "rejected"
                                THEN [auditDenied EXCEPT ![a] = @ + 1]
                                ELSE auditDenied
              /\ step' = step + 1
              /\ UNCHANGED <<tick, auditRequested>>

AdvanceTick ==
    /\ step < MaxSteps
    /\ tick < MaxTick
    /\ tick' = tick + 1
    /\ step' = step + 1
    /\ UNCHANGED <<approvals, resolvedBy, auditRequested, auditGranted, auditDenied>>

Done ==
    /\ step = MaxSteps
    /\ UNCHANGED vars

Next ==
    \/ \E a \in Approvals, n \in Humans, h \in Humans, d \in Deadlines : RequestValid(a, n, h, d)
    \/ \E a \in Approvals, n \in Humans, h \in Humans, d \in Deadlines : RequestInvalid(a, n, h, d)
    \/ \E a \in Approvals, actor \in Humans, t \in {"approved", "rejected"} : Resolve(a, actor, t)
    \/ AdvanceTick
    \/ Done

Spec == Init /\ [][Next]_vars

\* P-APPROVAL-01: Resolve-once — at most one decision audit, pending has no resolution.
ResolveOnce ==
    \A a \in Approvals :
        /\ auditGranted[a] + auditDenied[a] <= 1
        /\ approvals[a].status = "pending" =>
            /\ approvals[a].resolvedTick = 0
            /\ resolvedBy[a] = "none"
            /\ auditGranted[a] = 0
            /\ auditDenied[a] = 0

\* P-APPROVAL-01 (temporal action property): Terminal states are absorbing.
TerminalAbsorbing ==
    [][\A a \in Approvals :
        approvals[a].status \in TerminalStatuses =>
            /\ approvals'[a] = approvals[a]
            /\ resolvedBy'[a] = resolvedBy[a]
            /\ auditGranted'[a] = auditGranted[a]
            /\ auditDenied'[a] = auditDenied[a]]_vars

\* P-APPROVAL-02: Approved/rejected only within deadline; expired strictly after deadline.
DeadlineEnforced ==
    \A a \in Approvals :
        /\ approvals[a].status \in {"approved", "rejected"} =>
            approvals[a].resolvedTick <= approvals[a].deadlineTick
        /\ approvals[a].status = "expired" =>
            approvals[a].resolvedTick > approvals[a].deadlineTick

\* P-APPROVAL-03: Only the named human_did may transition a pending approval.
AuthorizedOnly ==
    \A a \in Approvals :
        approvals[a].status \in TerminalStatuses =>
            resolvedBy[a] = approvals[a].human

\* P-APPROVAL-04: Valid creation deadline & exact audit-status correspondence.
DeadlineAndAudit ==
    \A a \in Approvals :
        approvals[a].exists =>
            /\ approvals[a].deadlineTick > approvals[a].createdTick
            /\ auditRequested[a] = 1
            /\ (approvals[a].status = "approved" <=> auditGranted[a] = 1)
            /\ (approvals[a].status = "rejected" <=> auditDenied[a] = 1)
            /\ (approvals[a].status = "expired" => auditGranted[a] = 0 /\ auditDenied[a] = 0)

\* P-APPROVAL-05: No self-approval — a Nous can never create or resolve an approval naming itself.
NoSelfApproval ==
    \A a \in Approvals :
        /\ approvals[a].exists => approvals[a].human # approvals[a].nous
        /\ approvals[a].status \in TerminalStatuses => resolvedBy[a] # approvals[a].nous
=============================================================================
