---- MODULE Stage0Promotion ----
EXTENDS Naturals
(* P-PAIRPROMO-01: signing requires exact verified preparation from a protected main run. *)
VARIABLES protected, exact, complete, pinned, promoted
vars == <<protected,exact,complete,pinned,promoted>>
Init == /\ protected=FALSE /\ exact=FALSE /\ complete=FALSE /\ pinned=FALSE /\ promoted=FALSE
Prepare == /\ protected' \in BOOLEAN /\ exact' \in BOOLEAN /\ complete' \in BOOLEAN /\ pinned' \in BOOLEAN /\ promoted'=FALSE
Promote == /\ promoted'=(protected /\ exact /\ complete /\ pinned) /\ UNCHANGED <<protected,exact,complete,pinned>>
Next == Prepare \/ Promote
Spec == Init /\ [][Next]_vars
ExactPromotion == promoted => protected /\ exact /\ complete /\ pinned
====
