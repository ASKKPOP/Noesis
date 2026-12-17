---- MODULE DesktopModel ----
EXTENDS Naturals
VARIABLES desktop, selected, grid, attached, result
Models == 1..3
vars == <<desktop,selected,grid,attached,result>>
Init == /\ desktop \in BOOLEAN /\ selected \in Models /\ grid \in Models
        /\ attached = FALSE /\ result = selected
Join == /\ ~attached /\ attached' = TRUE
        /\ UNCHANGED <<desktop,selected,grid,result>>
Think == /\ result' = IF desktop \/ ~attached THEN selected ELSE grid
         /\ UNCHANGED <<desktop,selected,grid,attached>>
Next == Join \/ Think
Spec == Init /\ [][Next]_vars
TypeOK == /\ selected \in Models /\ grid \in Models /\ result \in Models
          /\ desktop \in BOOLEAN /\ attached \in BOOLEAN
\* P-DESKMODEL-01
OwnerSelection == desktop => result = selected
====
