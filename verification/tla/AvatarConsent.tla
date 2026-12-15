---- MODULE AvatarConsent ----
EXTENDS Naturals
CONSTANTS Sessions, Rooms
Contexts == Sessions \X (Rooms \cup {0})
VARIABLES current, approved, active
vars == <<current, approved, active>>
Init == current \in Contexts /\ approved = {} /\ active = FALSE
Confirm ==
  /\ current[2] # 0
  /\ approved' = {current}
  /\ active' = TRUE
  /\ UNCHANGED current
Stop ==
  /\ approved' = {}
  /\ active' = FALSE
  /\ UNCHANGED current
Change ==
  /\ current' \in Contexts \ {current}
  /\ approved' = {}
  /\ active' = FALSE
Next == Confirm \/ Stop \/ Change
Spec == Init /\ [][Next]_vars
TypeOK == current \in Contexts /\ approved \subseteq Contexts /\ active \in BOOLEAN
\* P-PULSE-05. 0 represents invalid room or exit.
Scoped == IF active THEN approved = {current} /\ current[2] # 0 ELSE approved = {}
====
