--------------------------- MODULE FirstActPlace ---------------------------
(* A citizen Nous gets its place on its first act (operator 2026-12-04).     *)
(* P-PLACE-01..03.  One Nous.  grid/src/integration/first-act-place.ts       *)
(*                                                                           *)
(* A request looks up the Civic-DID (async), then checks and creates in one  *)
(* step (no await), then saves the new record (async).  The operator may     *)
(* delete or suspend the Nous, and the Grid may restart, in between.         *)
(* A restart before the save loses the record: the Nous is then registered   *)
(* again.  That window is stated in the property, not hidden: AtMostOnce is  *)
(* claimed only while no restart has lost an unsaved record (`lost`).        *)
EXTENDS Naturals

CONSTANTS Requests, MaxRestarts

VARIABLES civic,     \* "active" or "revoked"
          record,    \* "none", "active", "suspended", "deleted"  (in memory)
          saved,     \* the same, in the database
          bound,     \* the Civic-DID reaches a runner
          pc,        \* per request: "idle", "looked", "done"
          seen,      \* per request: the civic status it looked up
          spawns,    \* nous.spawned entries in the audit chain
          lost,      \* a restart lost an unsaved record
          restarts

vars == <<civic, record, saved, bound, pc, seen, spawns, lost, restarts>>

Init == /\ civic = "active" /\ record = "none" /\ saved = "none" /\ bound = FALSE
        /\ pc = [r \in Requests |-> "idle"] /\ seen = [r \in Requests |-> "active"]
        /\ spawns = 0 /\ lost = FALSE /\ restarts = 0

Lookup(r) == /\ pc[r] = "idle"
             /\ pc' = [pc EXCEPT ![r] = "looked"] /\ seen' = [seen EXCEPT ![r] = civic]
             /\ UNCHANGED <<civic, record, saved, bound, spawns, lost, restarts>>

Create(r) == /\ pc[r] = "looked"
             /\ pc' = [pc EXCEPT ![r] = "done"]
             /\ IF bound \/ seen[r] # "active" \/ record \in {"suspended", "deleted"}
                  THEN UNCHANGED <<record, bound, spawns>>
                  ELSE /\ bound' = TRUE
                       /\ IF record = "none"
                            THEN record' = "active" /\ spawns' = spawns + 1
                            ELSE UNCHANGED <<record, spawns>>
             /\ UNCHANGED <<civic, saved, seen, lost, restarts>>

Save == /\ saved # record
        /\ saved' = record
        /\ UNCHANGED <<civic, record, bound, pc, seen, spawns, lost, restarts>>

Delete == /\ record \in {"active", "suspended"}
          /\ record' = "deleted" /\ saved' = "deleted" /\ bound' = FALSE
          /\ UNCHANGED <<civic, pc, seen, spawns, lost, restarts>>

Suspend == /\ record = "active" /\ ~bound
           /\ record' = "suspended" /\ saved' = "suspended"
           /\ UNCHANGED <<civic, bound, pc, seen, spawns, lost, restarts>>

Revoke == /\ civic = "active" /\ civic' = "revoked"
          /\ UNCHANGED <<record, saved, bound, pc, seen, spawns, lost, restarts>>

Restart == /\ restarts < MaxRestarts
           /\ restarts' = restarts + 1
           /\ lost' = (lost \/ (record # "none" /\ saved = "none"))
           /\ record' = saved /\ bound' = FALSE
           /\ pc' = [r \in Requests |-> IF pc[r] = "looked" THEN "done" ELSE pc[r]]
           /\ UNCHANGED <<civic, saved, seen, spawns>>

Next == \/ \E r \in Requests : Lookup(r) \/ Create(r)
        \/ Save \/ Delete \/ Suspend \/ Revoke \/ Restart

Spec == Init /\ [][Next]_vars /\ WF_vars(Next) /\ WF_vars(Save)

TypeOK == /\ civic \in {"active", "revoked"} /\ spawns \in 0..(MaxRestarts + 1)
          /\ record \in {"none", "active", "suspended", "deleted"}

\* P-PLACE-01: a binding exists only for an active record.
OnlyTheOwed == bound => record = "active"
\* P-PLACE-02: registered at most once (while no unsaved record was lost).
AtMostOnce == ~lost => spawns <= 1
\* P-PLACE-03: a deleted Nous is reached by nothing.
DeletedUnreachable == record = "deleted" => ~bound
\* A new record reaches the database.
EventuallySaved == [](record = "active" /\ saved = "none" => <>(saved # "none" \/ record # "active"))
=============================================================================
