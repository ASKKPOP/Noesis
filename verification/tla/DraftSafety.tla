----------------------------- MODULE DraftSafety -----------------------------
EXTENDS Naturals
\* First-person is the result of token classification. The output slot
\* models the last attempted save. The archive survives subsequent writes.
Kinds == {"legacy", "unverified", "ordinary", "unlabelled"}
VARIABLES archive, recalled, last, fresh, current, firstPerson
vars == <<archive, recalled, last, fresh, current, firstPerson>>
Init == /\ archive = {"legacy", "ordinary"} /\ recalled = {}
        /\ last = "none" /\ fresh = FALSE /\ current = FALSE /\ firstPerson = FALSE
Attempt ==
    /\ fresh' \in BOOLEAN /\ current' \in BOOLEAN /\ firstPerson' \in BOOLEAN
    /\ last' = IF fresh' /\ current' /\ ~firstPerson' THEN "unverified" ELSE "none"
    /\ archive' = IF last' = "none" THEN archive ELSE archive \cup {last'}
    /\ UNCHANGED recalled
Recall ==
    /\ recalled' = archive \ {"legacy", "unverified"}
    /\ UNCHANGED <<archive, last, fresh, current, firstPerson>>
Next == Attempt \/ Recall
Spec == Init /\ [][Next]_vars
TypeOK == /\ archive \subseteq Kinds /\ recalled \subseteq Kinds
          /\ last \in Kinds \cup {"none"}
          /\ fresh \in BOOLEAN /\ current \in BOOLEAN /\ firstPerson \in BOOLEAN
\* P-DRAFTSAFE-01
DraftIsolation ==
    /\ last \in {"none", "unverified"}
    /\ (last = "unverified") = (current /\ fresh /\ ~firstPerson)
    /\ "unlabelled" \notin archive
    /\ recalled \subseteq {"ordinary"}
=============================================================================
