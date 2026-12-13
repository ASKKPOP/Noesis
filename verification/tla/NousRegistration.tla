--------------------------- MODULE NousRegistration ---------------------------
(*
 * P-REGFLOW-04..07 — Transactional, grid-scoped NousRegistrationStore state
 * transitions under concurrent preScreen / polisReview interleaving.
 *
 *   P-REGFLOW-04 (TerminalImmutable):
 *     Once a registration reaches 'approved' or 'rejected', no subsequent or
 *     concurrent preScreen or polisReview can change its status.
 *
 *   P-REGFLOW-05 (ValidTransitions):
 *     preScreen transitions only requested -> polis_pending | rejected;
 *     polisReview transitions only polis_pending -> approved | rejected;
 *     guarded UPDATE enforces affectedRows = 1.
 *
 *   P-REGFLOW-06 (CrossGridIsolated):
 *     A caller scoped to Grid A can never read or mutate a filing belonging
 *     to Grid B (target_grid mismatch returns not_found and mutates nothing).
 *
 *   P-REGFLOW-07 (SingleWinningDecision):
 *     Under concurrent reviewers racing on the same filing (even with
 *     interleaved SELECT before UPDATE), at most one preScreen and at most
 *     one polisReview transition can ever commit for a given request.
 *)
EXTENDS Naturals

CONSTANTS
    Grids,
    Requests,
    Reviewers,
    MaxSteps

VARIABLES
    reqGrid,
    status,
    terminalSet,
    preScreenWins,
    polisReviewWins,
    crossGridMutations,
    invalidTransitions,
    inflight,
    inflightReq,
    inflightGrid,
    inflightDecision,
    step

vars == <<
    reqGrid, status, terminalSet, preScreenWins, polisReviewWins,
    crossGridMutations, invalidTransitions,
    inflight, inflightReq, inflightGrid, inflightDecision, step
>>

Statuses == {"requested", "polis_pending", "approved", "rejected"}
TerminalValues == {"none", "approved", "rejected"}
InflightKinds == {"idle", "prescreen_read", "polis_read"}

TypeOK ==
    /\ reqGrid \in [Requests -> Grids]
    /\ status \in [Requests -> Statuses]
    /\ terminalSet \in [Requests -> TerminalValues]
    /\ preScreenWins \in [Requests -> 0..MaxSteps]
    /\ polisReviewWins \in [Requests -> 0..MaxSteps]
    /\ crossGridMutations \in 0..MaxSteps
    /\ invalidTransitions \in 0..MaxSteps
    /\ inflight \in [Reviewers -> InflightKinds]
    /\ inflightReq \in [Reviewers -> Requests]
    /\ inflightGrid \in [Reviewers -> Grids]
    /\ inflightDecision \in [Reviewers -> BOOLEAN]
    /\ step \in 0..MaxSteps

Init ==
    /\ reqGrid = [r \in Requests |-> IF r = "r1" THEN "g1" ELSE "g2"]
    /\ status = [r \in Requests |-> "requested"]
    /\ terminalSet = [r \in Requests |-> "none"]
    /\ preScreenWins = [r \in Requests |-> 0]
    /\ polisReviewWins = [r \in Requests |-> 0]
    /\ crossGridMutations = 0
    /\ invalidTransitions = 0
    /\ inflight = [rev \in Reviewers |-> "idle"]
    /\ inflightReq = [rev \in Reviewers |-> "r1"]
    /\ inflightGrid = [rev \in Reviewers |-> "g1"]
    /\ inflightDecision = [rev \in Reviewers |-> TRUE]
    /\ step = 0

(* Phase 1 of preScreen: scoped SELECT WHERE request_id = r AND target_grid = g FOR UPDATE. *)
StartPreScreen(rev, r, g, pass) ==
    /\ step < MaxSteps
    /\ inflight[rev] = "idle"
    /\ IF reqGrid[r] = g /\ status[r] = "requested"
       THEN /\ inflight' = [inflight EXCEPT ![rev] = "prescreen_read"]
            /\ inflightReq' = [inflightReq EXCEPT ![rev] = r]
            /\ inflightGrid' = [inflightGrid EXCEPT ![rev] = g]
            /\ inflightDecision' = [inflightDecision EXCEPT ![rev] = pass]
       ELSE UNCHANGED <<inflight, inflightReq, inflightGrid, inflightDecision>>
    /\ step' = step + 1
    /\ UNCHANGED <<reqGrid, status, terminalSet, preScreenWins, polisReviewWins, crossGridMutations, invalidTransitions>>

(* Phase 2 of preScreen: guarded UPDATE ... WHERE request_id = r AND target_grid = g AND status = 'requested'. *)
CommitPreScreen(rev) ==
    /\ step < MaxSteps
    /\ inflight[rev] = "prescreen_read"
    /\ LET r == inflightReq[rev]
           g == inflightGrid[rev]
           next == IF inflightDecision[rev] THEN "polis_pending" ELSE "rejected"
       IN IF reqGrid[r] = g /\ status[r] = "requested"
          THEN /\ status' = [status EXCEPT ![r] = next]
               /\ terminalSet' = [terminalSet EXCEPT ![r] =
                    IF next = "rejected" /\ terminalSet[r] = "none" THEN "rejected" ELSE terminalSet[r]]
               /\ preScreenWins' = [preScreenWins EXCEPT ![r] = preScreenWins[r] + 1]
               /\ UNCHANGED <<crossGridMutations, invalidTransitions>>
          ELSE (* affectedRows = 0 -> rollback + NousRegistrationConflictError *)
               UNCHANGED <<status, terminalSet, preScreenWins, crossGridMutations, invalidTransitions>>
    /\ inflight' = [inflight EXCEPT ![rev] = "idle"]
    /\ step' = step + 1
    /\ UNCHANGED <<reqGrid, polisReviewWins, inflightReq, inflightGrid, inflightDecision>>

(* Phase 1 of polisReview: scoped SELECT WHERE request_id = r AND target_grid = g FOR UPDATE. *)
StartPolisReview(rev, r, g, approve) ==
    /\ step < MaxSteps
    /\ inflight[rev] = "idle"
    /\ IF reqGrid[r] = g /\ status[r] = "polis_pending"
       THEN /\ inflight' = [inflight EXCEPT ![rev] = "polis_read"]
            /\ inflightReq' = [inflightReq EXCEPT ![rev] = r]
            /\ inflightGrid' = [inflightGrid EXCEPT ![rev] = g]
            /\ inflightDecision' = [inflightDecision EXCEPT ![rev] = approve]
       ELSE UNCHANGED <<inflight, inflightReq, inflightGrid, inflightDecision>>
    /\ step' = step + 1
    /\ UNCHANGED <<reqGrid, status, terminalSet, preScreenWins, polisReviewWins, crossGridMutations, invalidTransitions>>

(* Phase 2 of polisReview: guarded UPDATE ... WHERE request_id = r AND target_grid = g AND status = 'polis_pending'. *)
CommitPolisReview(rev) ==
    /\ step < MaxSteps
    /\ inflight[rev] = "polis_read"
    /\ LET r == inflightReq[rev]
           g == inflightGrid[rev]
           next == IF inflightDecision[rev] THEN "approved" ELSE "rejected"
       IN IF reqGrid[r] = g /\ status[r] = "polis_pending"
          THEN /\ status' = [status EXCEPT ![r] = next]
               /\ terminalSet' = [terminalSet EXCEPT ![r] =
                    IF terminalSet[r] = "none" THEN next ELSE terminalSet[r]]
               /\ polisReviewWins' = [polisReviewWins EXCEPT ![r] = polisReviewWins[r] + 1]
               /\ UNCHANGED <<crossGridMutations, invalidTransitions>>
          ELSE (* affectedRows = 0 -> rollback + NousRegistrationConflictError *)
               UNCHANGED <<status, terminalSet, polisReviewWins, crossGridMutations, invalidTransitions>>
    /\ inflight' = [inflight EXCEPT ![rev] = "idle"]
    /\ step' = step + 1
    /\ UNCHANGED <<reqGrid, preScreenWins, inflightReq, inflightGrid, inflightDecision>>

Done == step = MaxSteps /\ UNCHANGED vars

Next ==
    \/ \E rev \in Reviewers, r \in Requests, g \in Grids, pass \in BOOLEAN :
           StartPreScreen(rev, r, g, pass)
    \/ \E rev \in Reviewers : CommitPreScreen(rev)
    \/ \E rev \in Reviewers, r \in Requests, g \in Grids, approve \in BOOLEAN :
           StartPolisReview(rev, r, g, approve)
    \/ \E rev \in Reviewers : CommitPolisReview(rev)
    \/ Done

Spec == Init /\ [][Next]_vars

(* P-REGFLOW-04: Terminal states ('approved', 'rejected') are strictly immutable. *)
TerminalImmutable ==
    \A r \in Requests :
        terminalSet[r] # "none" => status[r] = terminalSet[r]

(* P-REGFLOW-05: Only valid state-machine transitions occur. *)
ValidTransitions ==
    /\ invalidTransitions = 0
    /\ \A r \in Requests :
        /\ (status[r] = "approved" => preScreenWins[r] = 1 /\ polisReviewWins[r] = 1)
        /\ (polisReviewWins[r] > 0 => preScreenWins[r] = 1)
        /\ (status[r] = "polis_pending" => preScreenWins[r] = 1 /\ polisReviewWins[r] = 0)

(* P-REGFLOW-06: Grid A reviewer can never enter or mutate a Grid B filing. *)
CrossGridIsolated ==
    /\ crossGridMutations = 0
    /\ \A rev \in Reviewers :
        inflight[rev] # "idle" => inflightGrid[rev] = reqGrid[inflightReq[rev]]

(* P-REGFLOW-07: At most one preScreen and one polisReview ever succeed per request. *)
SingleWinningDecision ==
    \A r \in Requests :
        /\ preScreenWins[r] <= 1
        /\ polisReviewWins[r] <= 1

=============================================================================
