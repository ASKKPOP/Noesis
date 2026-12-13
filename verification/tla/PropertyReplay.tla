-------------------------- MODULE PropertyReplay --------------------------
EXTENDS Naturals
CONSTANT MaxTicks
VARIABLES tick, busy, replied
vars == <<tick, busy, replied>>
Init == /\ tick = 1 /\ busy \in BOOLEAN /\ replied = FALSE
Finish == /\ busy /\ busy' = FALSE /\ UNCHANGED <<tick, replied>>
Reply == /\ ~busy /\ ~replied /\ replied' = TRUE /\ UNCHANGED <<tick, busy>>
Advance == /\ replied /\ tick < MaxTicks /\ tick' = tick + 1
           /\ busy' \in BOOLEAN /\ replied' = FALSE
Done == /\ replied /\ tick = MaxTicks
Next == Finish \/ Reply \/ Advance \/ (Done /\ UNCHANGED vars)
Spec == Init /\ [][Next]_vars /\ WF_vars(Next)
\* P-PROPERTY-07: a reply cannot precede completion of a same-tick cycle.
Ordered == replied => ~busy
Complete == <>Done
==========================================================================
