---- MODULE MacStage0Installation ----
EXTENDS Naturals
(* P-MACSTAGE0-01. A separate durable marker is set before first creation.
   Absence or corruption after marking never reopens first install. *)
VARIABLES marked, state, initialized, creating
vars == <<marked,state,initialized,creating>>
Init == /\ marked=FALSE /\ state="missing" /\ initialized=FALSE /\ creating=FALSE
Mark == /\ ~marked /\ state="missing" /\ marked'=TRUE /\ creating'=TRUE /\ initialized'=FALSE /\ UNCHANGED state
Create == /\ marked /\ creating /\ ~initialized /\ state="missing" /\ state'="private" /\ initialized'=TRUE /\ creating'=FALSE /\ UNCHANGED marked
Lose == /\ initialized /\ state' \in {"missing","corrupt"} /\ UNCHANGED <<marked,initialized,creating>>
Crash == /\ creating /\ creating'=FALSE /\ UNCHANGED <<marked,state,initialized>>
Next == Mark \/ Create \/ Lose \/ Crash
Spec == Init /\ [][Next]_vars
NeverReset == /\ (initialized => marked) /\ (creating => marked /\ ~initialized)
====
