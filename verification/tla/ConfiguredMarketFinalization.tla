--------------------- MODULE ConfiguredMarketFinalization ---------------------
EXTENDS Integers
(* P-PYMARKET-01 / P-RSMARKET-01 / P-PYTYPEBFINAL-01 / P-RSTYPEBFINAL-01: exact current owner grant, scoped own sale or explicit target-Polis approval and policy.
   P-PYMARKET-01 / P-RSMARKET-01 / P-PYTYPEBFINAL-01 / P-RSTYPEBFINAL-01: durable exact key, reconciliation by immutable own receipt. *)
VARIABLES role, own, paused, revision, grantRevision, scope, reviewedAuthority, phase, observed, attempts, effect, exact, authorized, acknowledged
vars == <<role,own,paused,revision,grantRevision,scope,reviewedAuthority,phase,observed,attempts,effect,exact,authorized,acknowledged>>
Init == /\ role \in BOOLEAN /\ own \in BOOLEAN /\ paused=FALSE /\ revision=0 /\ grantRevision = -1
        /\ scope \in BOOLEAN /\ reviewedAuthority \in BOOLEAN /\ phase="new" /\ observed = -1
        /\ attempts=0 /\ effect=0 /\ exact \in BOOLEAN /\ authorized=TRUE /\ acknowledged=FALSE
Current == role /\ own /\ scope /\ reviewedAuthority /\ ~paused /\ revision=grantRevision
Approve == /\ phase \in {"new","ready","sent"} /\ role /\ own /\ scope /\ reviewedAuthority /\ ~paused
           /\ grantRevision'=revision /\ phase'=(IF phase="sent" THEN "sent" ELSE "ready") /\ observed' = -1
           /\ UNCHANGED <<role,own,paused,revision,scope,reviewedAuthority,attempts,effect,exact,authorized,acknowledged>>
Policy == /\ revision<2 /\ revision'=revision+1 /\ paused'=~paused /\ observed' = -1
          /\ UNCHANGED <<role,own,grantRevision,scope,reviewedAuthority,phase,attempts,effect,exact,authorized,acknowledged>>
ChangeScope == /\ role' \in BOOLEAN /\ own' \in BOOLEAN /\ scope' \in BOOLEAN /\ observed' = -1
               /\ UNCHANGED <<paused,revision,grantRevision,reviewedAuthority,phase,attempts,effect,exact,authorized,acknowledged>>
Probe == /\ phase \in {"ready","sent"} /\ effect=0 /\ Current /\ observed'=revision
         /\ UNCHANGED <<role,own,paused,revision,grantRevision,scope,reviewedAuthority,phase,attempts,effect,exact,authorized,acknowledged>>
Send == /\ phase \in {"ready","sent"} /\ attempts<2 /\ effect=0 /\ Current /\ observed=revision
        /\ attempts'=attempts+1 /\ effect' \in {0,1} /\ phase' \in {"sent","hold"} /\ observed' = -1 /\ authorized'=Current
        /\ UNCHANGED <<role,own,paused,revision,grantRevision,scope,reviewedAuthority,exact,acknowledged>>
Receipt == /\ phase \in {"sent","hold"} /\ effect=1 /\ exact /\ ~paused
           /\ phase'="done" /\ acknowledged'=TRUE
           /\ UNCHANGED <<role,own,paused,revision,grantRevision,scope,reviewedAuthority,observed,attempts,effect,exact,authorized>>
Next == Approve \/ Policy \/ ChangeScope \/ Probe \/ Send \/ Receipt
Spec == Init /\ [][Next]_vars
TypeOK == role \in BOOLEAN /\ own \in BOOLEAN /\ paused \in BOOLEAN /\ revision \in 0..2 /\ grantRevision \in -1..2 /\ scope \in BOOLEAN /\ reviewedAuthority \in BOOLEAN /\ phase \in {"new","ready","sent","hold","done"} /\ observed \in -1..2 /\ attempts \in 0..2 /\ effect \in 0..1 /\ exact \in BOOLEAN /\ authorized \in BOOLEAN /\ acknowledged \in BOOLEAN
Authority == authorized
ReceiptOnly == (acknowledged => exact /\ effect=1) /\ (phase="done" => acknowledged)
AtMostOnce == effect \in 0..1
=============================================================================
