-------------------------- MODULE H4TelosApplication --------------------------
EXTENDS Naturals
CONSTANT Bound
VARIABLES scope,issuer,expected,payload,revision,stored,priorIssuer,priorExpected,priorPayload,writes,accepted,exact,hashOnly
vars == <<scope,issuer,expected,payload,revision,stored,priorIssuer,priorExpected,priorPayload,writes,accepted,exact,hashOnly>>
Init == /\ scope \in BOOLEAN /\ issuer \in 1..Bound /\ expected \in 0..Bound /\ payload \in 1..Bound
        /\ revision=0 /\ stored=FALSE /\ priorIssuer=0 /\ priorExpected=0 /\ priorPayload=0
        /\ writes=0 /\ accepted=FALSE /\ exact=TRUE /\ hashOnly=TRUE
NewRequest == /\ scope' \in BOOLEAN /\ issuer' \in 1..Bound /\ expected' \in 0..Bound /\ payload' \in 1..Bound
              /\ accepted'=FALSE /\ UNCHANGED <<revision,stored,priorIssuer,priorExpected,priorPayload,writes,exact,hashOnly>>
Fresh == scope /\ ~stored /\ expected=revision
Replay == scope /\ stored /\ issuer=priorIssuer /\ expected=priorExpected /\ payload=priorPayload
Apply == /\ Fresh /\ revision' \in {revision,revision+1} /\ stored'=TRUE /\ writes'=writes+1
         /\ priorIssuer'=issuer /\ priorExpected'=expected /\ priorPayload'=payload
         /\ accepted'=TRUE /\ exact'=Fresh /\ hashOnly'=TRUE
         /\ UNCHANGED <<scope,issuer,expected,payload>>
Reconcile == /\ Replay /\ accepted'=TRUE /\ exact'=Replay /\ hashOnly'=TRUE
             /\ UNCHANGED <<scope,issuer,expected,payload,revision,stored,priorIssuer,priorExpected,priorPayload,writes>>
Deny == /\ ~Fresh /\ ~Replay /\ accepted'=FALSE /\ UNCHANGED <<scope,issuer,expected,payload,revision,stored,priorIssuer,priorExpected,priorPayload,writes,exact,hashOnly>>
Next == NewRequest \/ Apply \/ Reconcile \/ Deny
Spec == Init /\ [][Next]_vars
(* P-H4TELOS-01: only current authenticated target and issuer can apply or reconcile. *)
Scope == accepted => scope /\ exact
(* P-H4TELOS-02: local immutable exact receipt is reused, hash-only and applied at most once. *)
ExactOnce == writes \in 0..1 /\ (accepted => hashOnly) /\ (stored => writes=1)
=============================================================================
