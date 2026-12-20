--------------------------- MODULE AppealSanctionGate ---------------------------
EXTENDS TLC
VARIABLES identity, standing, route, permitted
vars == <<identity, standing, route, permitted>>
Identities == {"active", "inactive", "anonymous"}
Standing == {"regular", "frozen", "exiled", "unavailable"}
Routes == {"ownAppeal", "other"}
Allowed(i,s,r) == i = "active" /\ s # "unavailable" /\ (s = "regular" \/ r = "ownAppeal")
Init == /\ identity = "anonymous" /\ standing = "unavailable" /\ route = "other" /\ permitted = FALSE
Next == \E i \in Identities, s \in Standing, r \in Routes :
    /\ identity' = i /\ standing' = s /\ route' = r /\ permitted' = Allowed(i,s,r)
Spec == Init /\ [][Next]_vars
\* P-APPEALGATE-01: sanctions never bestow general Grid access; the active appellant retains access to their scoped appeal route.
Scoped == /\ (permitted => identity = "active" /\ standing # "unavailable")
          /\ (standing \in {"frozen","exiled"} /\ route = "other" => ~permitted)
          /\ (identity = "active" /\ standing \in {"frozen","exiled"} /\ route = "ownAppeal" => permitted)
=============================================================================
