------------------------- MODULE JoinedGridLaunch -------------------------
EXTENDS Naturals
CONSTANTS Grids
None == "local"
Targets == Grids \cup {None}
VARIABLES selected, on, legacy, inherited, launched
vars == <<selected, on, legacy, inherited, launched>>

Init == /\ selected \in Targets /\ on \in BOOLEAN /\ legacy \in Targets /\ inherited \in Targets
        /\ launched = "stopped"

Destination == IF on THEN selected ELSE legacy

Launch ==
    /\ launched = "stopped" /\ (~on \/ selected # None)
    /\ launched' = Destination
    /\ UNCHANGED <<selected, on, legacy, inherited>>

Stop ==
    /\ launched # "stopped" /\ launched' = "stopped"
    /\ UNCHANGED <<selected, on, legacy, inherited>>

Configure == /\ launched = "stopped"
             /\ selected' \in Targets /\ on' \in BOOLEAN
             /\ legacy' \in Targets /\ inherited' \in Targets
             /\ UNCHANGED launched

Spec == Init /\ [][Launch \/ Stop \/ Configure]_vars
TypeOK == /\ selected \in Targets /\ on \in BOOLEAN /\ legacy \in Targets /\ inherited \in Targets
          /\ launched \in Targets \cup {"stopped"}

\* P-JOINROUTE-01
OwnerDestination ==
    launched # "stopped" => IF on THEN selected \in Grids /\ launched = selected ELSE launched = legacy
============================================================================
