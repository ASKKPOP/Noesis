---- MODULE RealWork ----
EXTENDS Naturals, FiniteSets
CONSTANT Steps
VARIABLES done, saved, flags, attempted, before
vars == <<done,saved,flags,attempted,before>>
Required == {"builder","approved","matching","current"}
Init == /\ done = 0 /\ saved = {} /\ flags = {} /\ attempted = FALSE /\ before = 0
Persist == /\ done < Steps /\ flags' \in SUBSET Required
           /\ saved' = IF flags' = Required THEN saved \cup {done+1} ELSE saved
           /\ attempted' = FALSE /\ before' = done /\ UNCHANGED done
Commit == /\ done < Steps /\ flags' \in SUBSET Required
          /\ attempted' = (flags' = Required /\ done+1 \in saved)
          /\ before' = done
          /\ done' = IF attempted' THEN done+1 ELSE done
          /\ UNCHANGED saved
Restart == /\ attempted' = FALSE /\ before' = done /\ UNCHANGED <<done,saved,flags>>
Next == Persist \/ Commit \/ Restart
Spec == Init /\ [][Next]_vars
TypeOK == done \in 0..Steps /\ saved \subseteq 1..Steps /\ flags \subseteq Required /\ attempted \in BOOLEAN /\ before \in 0..Steps
\* P-WORKREAL-01
EvidenceFirst == /\ 1..done \subseteq saved
                 /\ attempted => (flags = Required /\ done = before+1 /\ done \in saved)
====
