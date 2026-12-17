---- MODULE AutoLocal ----
VARIABLES eligible, installed, available, useApp, joined
vars == <<eligible, installed, available, useApp, joined>>
Init == /\ eligible \in BOOLEAN /\ installed \in BOOLEAN /\ available \in BOOLEAN
        /\ useApp = FALSE /\ joined = FALSE
Next == /\ useApp' = (eligible /\ installed /\ ~available)
        /\ joined' = TRUE
        /\ UNCHANGED <<eligible, installed, available>>
\* P-AUTOLOCAL-01
Selection == useApp <=> (joined /\ eligible /\ installed /\ ~available)
====
