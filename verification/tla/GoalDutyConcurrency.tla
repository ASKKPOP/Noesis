---------------------------- MODULE GoalDutyConcurrency ----------------------------
VARIABLES economic, otherBusy, current, observed
vars == <<economic, otherBusy, current, observed>>
Owners == {"none", "legacy", "typed"}
Init == /\ economic = "none" /\ otherBusy = FALSE /\ current = TRUE /\ observed = "unchecked"
ResetCheck == observed' = "unchecked"
Reserve == /\ economic = "none" /\ economic' \in {"legacy", "typed"}
           /\ ResetCheck /\ UNCHANGED <<otherBusy,current>>
Release == /\ economic # "none" /\ economic' = "none"
           /\ ResetCheck /\ UNCHANGED <<otherBusy,current>>
Change == /\ otherBusy' \in BOOLEAN /\ current' \in BOOLEAN
          /\ ResetCheck /\ UNCHANGED economic
Check == /\ observed' = IF current /\ ~otherBusy /\ economic # "legacy" THEN "available" ELSE "busy"
         /\ UNCHANGED <<economic,otherBusy,current>>
Next == Reserve \/ Release \/ Change \/ Check
Spec == Init /\ [][Next]_vars
TypeOK == /\ economic \in Owners /\ otherBusy \in BOOLEAN /\ current \in BOOLEAN
          /\ observed \in {"unchecked","available","busy"}
\* P-GOALPAY-03: a typed model-free poll is not an inference competitor,
\* but pause/revocation, a legacy economic cycle or other busy work still blocks.
TypedPollNonblocking == /\ (observed = "available" => current /\ ~otherBusy /\ economic # "legacy")
                       /\ (observed = "busy" => ~current \/ otherBusy \/ economic = "legacy")
=============================================================================
