-------------------------- MODULE Stage0PairedPreparation --------------------------
EXTENDS Naturals, FiniteSets
CONSTANT Complete
Kinds == {"grid","rust","python"}
VARIABLES protected,current,ci,built,matched,rows,prepared,valid,signed
vars == <<protected,current,ci,built,matched,rows,prepared,valid,signed>>
Init == /\ protected \in BOOLEAN /\ current \in BOOLEAN /\ ci \in BOOLEAN
        /\ built={} /\ matched={} /\ rows \in {0,Complete-1,Complete}
        /\ prepared=FALSE /\ valid=TRUE /\ signed=FALSE
Build == /\ protected /\ current /\ ci /\ \E k \in Kinds\built:
             /\ built'=built\cup{k} /\ matched'=matched
        /\ UNCHANGED <<protected,current,ci,rows,prepared,valid,signed>>
Verify == /\ \E k \in built\matched: matched'=matched\cup{k}
          /\ UNCHANGED <<protected,current,ci,built,rows,prepared,valid,signed>>
Change == /\ current'=FALSE /\ prepared'=FALSE
          /\ UNCHANGED <<protected,ci,built,matched,rows,valid,signed>>
ChangeArtifact == /\ \E k \in matched: matched'=matched\{k}
                  /\ prepared'=FALSE
                  /\ UNCHANGED <<protected,current,ci,built,rows,valid,signed>>
CompleteEvidence == protected /\ current /\ ci /\ matched=Kinds /\ rows=Complete
Prepare == /\ CompleteEvidence /\ prepared'=TRUE /\ valid'=CompleteEvidence
           /\ UNCHANGED <<protected,current,ci,built,matched,rows,signed>>
Next == Build \/ Verify \/ Change \/ ChangeArtifact \/ Prepare \/ UNCHANGED vars
Spec == Init /\ [][Next]_vars
(* P-PAIRPREP-01: unsigned preparation requires exact protected commit, reviewed CI, actual measured paired bytes. *)
Scope == prepared => protected /\ current /\ ci /\ matched=Kinds /\ valid
(* P-PAIRPREP-02: incomplete evidence cannot prepare, signing is unreachable even with all rows. *)
Evidence == prepared => rows=Complete
NoSign == ~signed
=============================================================================
