----------------------- MODULE MacWorkApproval -----------------------------
EXTENDS Naturals
(* P-MACWORK-01 same current scope, permitted public fields and reviewed exact projection. *)
VARIABLES revision, reviewed, valid, role, preview, submitted, authorized, immutable
vars == <<revision,reviewed,valid,role,preview,submitted,authorized,immutable>>
Init == /\ revision=0 /\ reviewed=0 /\ valid \in BOOLEAN /\ role \in BOOLEAN
        /\ preview=FALSE /\ submitted=FALSE /\ authorized=TRUE /\ immutable=TRUE
Preview == /\ ~preview /\ valid /\ role /\ revision=reviewed /\ preview'=TRUE
           /\ UNCHANGED <<revision,reviewed,valid,role,submitted,authorized,immutable>>
Change == /\ revision=0 /\ revision'=1 /\ UNCHANGED <<reviewed,valid,role,preview,submitted,authorized,immutable>>
Submit(confirm, same) == /\ preview /\ ~submitted /\ confirm /\ same /\ revision=reviewed /\ valid /\ role
    /\ submitted'=TRUE /\ authorized'=(revision=reviewed /\ valid /\ role /\ confirm) /\ immutable'=same
    /\ UNCHANGED <<revision,reviewed,valid,role,preview>>
Next == Preview \/ Change \/ \E confirm \in BOOLEAN,same \in BOOLEAN:Submit(confirm,same)
Spec == Init /\ [][Next]_vars
TypeOK == /\ revision \in 0..1 /\ reviewed=0 /\ valid \in BOOLEAN /\ role \in BOOLEAN /\ preview \in BOOLEAN /\ submitted \in BOOLEAN /\ authorized \in BOOLEAN /\ immutable \in BOOLEAN
SafeSubmit == submitted => authorized /\ immutable /\ preview
=============================================================================
