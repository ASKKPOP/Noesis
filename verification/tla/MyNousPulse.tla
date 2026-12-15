---- MODULE MyNousPulse ----
EXTENDS Integers
CONSTANTS Owners, Communities, Last, Window
Times == 0..Last
Pairs == Owners \X Communities
VARIABLES now, event, visible, current, pending, decision, authorized
vars == <<now, event, visible, current, pending, decision, authorized>>

Init ==
    /\ now = 0 /\ event = 0 /\ visible = TRUE
    /\ current \in Pairs /\ pending = {}
    /\ decision = "none" /\ authorized = FALSE

Refresh ==
    /\ now' \in Times /\ event' \in Times
    /\ visible' = (event' > now' - Window /\ event' <= now')
    /\ UNCHANGED <<current, pending, decision, authorized>>

Select ==
    /\ current' \in Pairs
    /\ decision' = "none" /\ authorized' = FALSE
    /\ UNCHANGED <<now, event, visible, pending>>

Request ==
    /\ pending' = {current}
    /\ decision' = "none" /\ authorized' = FALSE
    /\ UNCHANGED <<now, event, visible, current>>

Decide ==
    /\ decision' \in {"yes", "no"}
    /\ authorized' = (decision' = "yes" /\ current \in pending)
    /\ pending' = {}
    /\ UNCHANGED <<now, event, visible, current>>

Next == Refresh \/ Select \/ Request \/ Decide
Spec == Init /\ [][Next]_vars
TypeOK ==
    /\ now \in Times /\ event \in Times /\ visible \in BOOLEAN
    /\ current \in Pairs /\ pending \in SUBSET Pairs
    /\ decision \in {"none","yes","no"} /\ authorized \in BOOLEAN

\* P-PULSE-01 Scale a day to Window ticks.
InDay == visible = (now - event \in 0..(Window - 1))

\* P-PULSE-02 Validate against the pre-decision request, including replays.
Consumed == decision # "none" => pending = {}
ExactConsent == [][Decide => (authorized' = (pending = {current} /\ decision' = "yes"))]_vars
====
