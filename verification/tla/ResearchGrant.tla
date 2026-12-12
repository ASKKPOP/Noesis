--------------------------- MODULE ResearchGrant ---------------------------
EXTENDS Naturals
CONSTANT MaxRevision
VARIABLES revision, enabled, reservation, effect
vars == <<revision, enabled, reservation, effect>>
Init == /\ revision = 0 /\ enabled = FALSE
        /\ reservation = MaxRevision + 1 /\ effect = <<>>
SetAccess == /\ revision < MaxRevision
             /\ enabled' = ~enabled /\ revision' = revision + 1
             /\ UNCHANGED <<reservation, effect>>
Reserve == /\ enabled /\ reservation' = revision
           /\ UNCHANGED <<revision, enabled, effect>>
Send == /\ enabled /\ reservation = revision /\ effect = <<>>
        /\ effect' = <<reservation, revision, enabled>>
        /\ UNCHANGED <<revision, enabled, reservation>>
Next == SetAccess \/ Reserve \/ Send
Spec == Init /\ [][Next]_vars

\* P-NAUTO-07
CurrentGrant == effect = <<>> \/ (effect[1] = effect[2] /\ effect[3] = TRUE)
=============================================================================
