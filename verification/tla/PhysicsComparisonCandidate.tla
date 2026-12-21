------------------- MODULE PhysicsComparisonCandidate -------------------
EXTENDS Integers
(* P-GRIDPLAN-01 / P-GRIDPHYS-01: typed public owner grant, current scope, goal and resource budget precede ranking.
   P-GRIDPLAN-02 / P-GRIDPHYS-02: comparison never dispatches; immutable observed own receipt consumes at most one slot. *)
VARIABLES owner,publicSpec,scope,goal,budget,paused,key,receipt,slots,ranked,authorized,dispatch
vars == <<owner,publicSpec,scope,goal,budget,paused,key,receipt,slots,ranked,authorized,dispatch>>
Init == /\ owner \in BOOLEAN /\ publicSpec \in BOOLEAN /\ scope \in BOOLEAN /\ goal \in BOOLEAN
        /\ budget \in 0..1 /\ paused \in BOOLEAN /\ key \in BOOLEAN /\ (key => owner /\ publicSpec) /\ receipt=FALSE /\ slots=0
        /\ ranked=FALSE /\ authorized=TRUE /\ dispatch=FALSE
Eligible == owner /\ publicSpec /\ scope /\ goal /\ budget>slots /\ ~paused /\ ~receipt
Compare == /\ ranked'=Eligible /\ authorized'=(~ranked' \/ Eligible)
           /\ UNCHANGED <<owner,publicSpec,scope,goal,budget,paused,key,receipt,slots,dispatch>>
Change == /\ scope' \in BOOLEAN /\ goal' \in BOOLEAN /\ paused' \in BOOLEAN /\ ranked'=FALSE
          /\ UNCHANGED <<owner,publicSpec,budget,key,receipt,slots,authorized,dispatch>>
Observe == /\ key /\ owner /\ publicSpec /\ ~receipt /\ receipt'=TRUE /\ slots'=slots+1 /\ ranked'=FALSE
           /\ UNCHANGED <<owner,publicSpec,scope,goal,budget,paused,key,authorized,dispatch>>
Next == Compare \/ Change \/ Observe
Spec == Init /\ [][Next]_vars
Authority == authorized /\ (ranked => Eligible)
NoDispatch == ~dispatch
ReceiptOnce == slots \in 0..1 /\ (slots=1 => receipt /\ key /\ owner /\ publicSpec)
=============================================================================
