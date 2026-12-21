-------------------------- MODULE H4RuntimeDelivery --------------------------
EXTENDS Naturals
CONSTANT Window
VARIABLES claimed, role, match, now, started, deadline, authorized, applied, appliedAt,
          pending, complete, writes, exact
vars == <<claimed,role,match,now,started,deadline,authorized,applied,appliedAt,pending,complete,writes,exact>>
Init == /\ claimed=FALSE /\ role \in BOOLEAN /\ match \in BOOLEAN /\ now=0
        /\ started=0 /\ deadline=0 /\ authorized=FALSE /\ applied=FALSE /\ appliedAt=0
        /\ pending=FALSE /\ complete=FALSE /\ writes=0 /\ exact=TRUE
Change == /\ role' \in BOOLEAN /\ match' \in BOOLEAN
          /\ UNCHANGED <<claimed,now,started,deadline,authorized,applied,appliedAt,pending,complete,writes,exact>>
Tick == /\ now<2*Window+1 /\ now'=now+1
        /\ UNCHANGED <<claimed,role,match,started,deadline,authorized,applied,appliedAt,pending,complete,writes,exact>>
Claim == /\ ~claimed /\ role /\ claimed'=TRUE /\ authorized'=TRUE /\ started'=now /\ deadline'=now+Window
         /\ UNCHANGED <<role,match,now,applied,appliedAt,pending,complete,writes,exact>>
Valid == claimed /\ authorized /\ match /\ now>=started /\ now<=deadline /\ ~applied
Apply == /\ Valid /\ applied'=TRUE /\ appliedAt'=now /\ pending'=TRUE /\ writes'=writes+1 /\ exact'=match
         /\ UNCHANGED <<claimed,role,match,now,started,deadline,authorized,complete>>
(* Crash/restart preserves the durable profile mutation and exact receipt together. *)
Crash == UNCHANGED vars
Ack == /\ pending /\ match /\ pending'=FALSE /\ complete'=TRUE
       /\ UNCHANGED <<claimed,role,match,now,started,deadline,authorized,applied,appliedAt,writes,exact>>
Next == Change \/ Tick \/ Claim \/ Apply \/ Crash \/ Ack
Spec == Init /\ [][Next]_vars
(* P-H4DELIVERY-01: application requires one authenticated in-window matched claim. *)
Scope == applied => claimed /\ authorized /\ exact /\ appliedAt>=started /\ appliedAt<=deadline
(* P-H4DELIVERY-02: mutation and receipt atomic, restart/retry only ACK, at most one local effect. *)
Receipt == writes \in 0..1 /\ (applied = (writes=1)) /\ (applied = (pending \/ complete)) /\ ~(pending /\ complete)
=============================================================================
