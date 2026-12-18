---------------------------- MODULE GoalProposalList ----------------------------
EXTENDS Naturals, Sequences, FiniteSets
Ids == 1..2
Phases == {"open", "reveal", "invalid"}
Rows == [id : 0..2, phase : Phases, object : BOOLEAN]
Lists == UNION {[1..n -> Rows] : n \in 0..3}
Outcomes == {"unread", "retain", "reveal", "absent"}
VARIABLES rows, envelope, outcome, done
vars == <<rows, envelope, outcome, done>>
WellFormed == /\ envelope
              /\ \A i \in DOMAIN rows : rows[i].object /\ rows[i].id \in Ids /\ rows[i].phase # "invalid"
              /\ \A i,j \in DOMAIN rows : i # j => rows[i].id # rows[j].id
Target == {i \in DOMAIN rows : rows[i].id = 1}
Decide == IF ~WellFormed THEN "unread" ELSE
            IF Target = {} THEN "absent" ELSE
              IF rows[CHOOSE i \in Target : TRUE].phase = "reveal" THEN "reveal" ELSE "retain"
Init == /\ rows \in Lists /\ envelope \in BOOLEAN /\ outcome = "unread" /\ done = FALSE
Step == /\ ~done /\ outcome' = Decide /\ done' = TRUE /\ UNCHANGED <<rows,envelope>>
Next == Step \/ (done /\ UNCHANGED vars)
Spec == Init /\ [][Next]_vars
TypeOK == /\ rows \in Lists /\ envelope \in BOOLEAN /\ outcome \in Outcomes /\ done \in BOOLEAN
\* P-GOALLIST-01: an unreadable or ambiguous list authorizes neither send nor cleanup.
InvalidRetained == ~WellFormed => outcome = "unread"
\* An accepted complete list alone may report absence or the target's exact phase.
ExactObservation == done /\ WellFormed =>
  /\ (outcome = "absent") = (Target = {})
  /\ (outcome = "reveal") = (\E i \in Target : rows[i].phase = "reveal")
===============================================================================
