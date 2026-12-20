------------------------- MODULE MacCurationApproval -------------------------
EXTENDS Naturals
VARIABLES reviewed, current, validAction, submitted, safe
vars == <<reviewed,current,validAction,submitted,safe>>
Init == /\ reviewed = FALSE /\ current = TRUE /\ validAction = FALSE /\ submitted = FALSE /\ safe = TRUE
Review(ok) == /\ reviewed' = TRUE /\ validAction' = ok /\ UNCHANGED <<current,submitted,safe>>
Expire == /\ current' = FALSE /\ reviewed' = FALSE /\ validAction' = FALSE /\ UNCHANGED <<submitted,safe>>
Approve == /\ reviewed /\ current /\ validAction /\ submitted' = TRUE /\ safe' = (safe /\ reviewed /\ current /\ validAction) /\ UNCHANGED <<reviewed,current,validAction>>
Next == (\E ok \in BOOLEAN: Review(ok)) \/ Expire \/ Approve
Spec == Init /\ [][Next]_vars
(* P-MACCUR-01: trace invariant through the explicit approval transition. *)
LegalApproval == safe
=============================================================================
