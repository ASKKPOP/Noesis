---------------------------- MODULE AppealReceipt ----------------------------
EXTENDS Naturals
VARIABLES filed, pendingCase, receipt, authorized
vars == <<filed,pendingCase,receipt,authorized>>
Init == /\ filed = FALSE /\ pendingCase = FALSE /\ receipt = FALSE /\ authorized = TRUE
File(own,active,convicted,exact,commit,frozen) ==
    /\ ~filed /\ own /\ active /\ convicted /\ exact
    /\ filed' = commit /\ pendingCase' = commit /\ receipt' = commit
    /\ authorized' = (~commit \/ (own /\ active /\ convicted /\ exact))
Next == \E own,active,convicted,exact,commit,frozen \in BOOLEAN: File(own,active,convicted,exact,commit,frozen)
Spec == Init /\ [][Next]_vars
(* P-APPEALCAS-01: exact own active convicted sanction alone permits a new appeal. *)
Authority == receipt => authorized
(* P-APPEALCAS-02: appeal, case and immutable receipt are committed together. *)
Atomic == (filed = pendingCase) /\ (pendingCase = receipt)
=============================================================================
