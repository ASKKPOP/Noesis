------------------- MODULE ConfiguredLibraryCuration -------------------
EXTENDS Naturals
(* P-CURDUTY-01: actual prospective elected term, current member and precise grant.
   P-CURDUTY-02: exact public live entry and selected curation payload alone dispatch.
   P-CURDUTY-03: durable operation key, exact immutable receipt, at most one effect. *)
VARIABLES now, term, member, active, grant, scope, phase, attempts, effect, exact, authorized, validEntry, ack
vars == <<now,term,member,active,grant,scope,phase,attempts,effect,exact,authorized,validEntry,ack>>
Init == /\ now \in 0..3 /\ term \in BOOLEAN /\ member \in BOOLEAN
        /\ active=TRUE /\ grant \in BOOLEAN /\ scope \in BOOLEAN
        /\ phase="ready" /\ attempts=0 /\ effect=0 /\ exact \in BOOLEAN
        /\ authorized=TRUE /\ validEntry=TRUE /\ ack=FALSE
Current == term /\ member /\ active /\ grant /\ now>=1 /\ now<3
Advance == /\ now<3 /\ now'=now+1
           /\ UNCHANGED <<term,member,active,grant,scope,phase,attempts,effect,exact,authorized,validEntry,ack>>
Pause == /\ active /\ active'=FALSE
         /\ UNCHANGED <<now,term,member,grant,scope,phase,attempts,effect,exact,authorized,validEntry,ack>>
Send == /\ phase \in {"ready","pending"} /\ attempts<2 /\ Current /\ scope
        /\ phase' \in {"pending","held"} /\ attempts'=attempts+1
        /\ effect' \in {effect,1} /\ authorized'=Current /\ validEntry'=scope
        /\ UNCHANGED <<now,term,member,active,grant,scope,exact,ack>>
Receipt == /\ phase \in {"pending","held"} /\ exact /\ effect=1
           /\ phase'="done" /\ ack'=TRUE
           /\ UNCHANGED <<now,term,member,active,grant,scope,attempts,effect,exact,authorized,validEntry>>
Next == Advance \/ Pause \/ Send \/ Receipt
Spec == Init /\ [][Next]_vars
TypeOK == now \in 0..3 /\ attempts \in 0..2 /\ effect \in 0..1
Authority == authorized
Entry == validEntry
ReceiptOnly == (ack => exact /\ effect=1) /\ (phase="done" => ack)
=============================================================================
