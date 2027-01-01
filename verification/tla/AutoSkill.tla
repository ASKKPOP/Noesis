----------------------------- MODULE AutoSkill -----------------------------
EXTENDS Naturals, FiniteSets
CONSTANT MaxTick
\* One candidate skill. Different owner, goal and revision are separate
\* classes of ineligible receipts. Replaying a tick cannot add support.
Ticks == 1..MaxTick
Scopes == {"local", "otherOwner", "otherGoal", "otherRevision"}
VARIABLES receipts, slot, full, acquired, writes, conflict
vars == <<receipts, slot, full, acquired, writes, conflict>>
Init == /\ receipts = {} /\ slot = "empty" /\ full = FALSE
        /\ acquired = FALSE /\ writes = 0 /\ conflict = FALSE
Save ==
    /\ \E r \in Scopes \X Ticks : receipts' = receipts \cup {r}
    /\ UNCHANGED <<slot, full, acquired, writes, conflict>>
Learn ==
    LET eligible == {r \in receipts : r[1] = "local"}
        create == /\ Cardinality(eligible) >= 2 /\ ~acquired
                  /\ slot = "empty" /\ ~full
    IN /\ slot' = IF create THEN "fixedWorkflow" ELSE slot
       /\ acquired' = (acquired \/ create)
       /\ writes' = IF create THEN writes + 1 ELSE writes
       /\ conflict' = (conflict \/ (create /\ (full \/ slot # "empty")))
       /\ UNCHANGED <<receipts, full>>
Edit ==
    /\ slot' \in {"empty", "manual"}
    /\ UNCHANGED <<receipts, full, acquired, writes, conflict>>
Capacity == /\ full' = ~full /\ UNCHANGED <<receipts, slot, acquired, writes, conflict>>
Next == Save \/ Learn \/ Edit \/ Capacity
Spec == Init /\ [][Next]_vars
TypeOK == /\ receipts \subseteq (Scopes \X Ticks)
          /\ slot \in {"empty", "manual", "fixedWorkflow", "draftText"}
          /\ full \in BOOLEAN /\ acquired \in BOOLEAN /\ conflict \in BOOLEAN
          /\ writes \in Nat
\* P-AUTOSKILL-01
SafeAcquisition ==
    /\ ~conflict /\ writes <= 1 /\ slot # "draftText"
    /\ acquired = (writes = 1)
    /\ acquired => \E i,j \in Ticks :
                   /\ i # j /\ <<"local", i>> \in receipts /\ <<"local", j>> \in receipts
=============================================================================
