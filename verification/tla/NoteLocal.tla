---- MODULE NoteLocal ----
EXTENDS Naturals
VARIABLES status, missing, eligible, current, free, count, done
vars == <<status, missing, eligible, current, free, count, done>>
Init == /\ status \in {200, 404, 429, 500}
        /\ missing \in BOOLEAN /\ eligible \in BOOLEAN
        /\ current \in BOOLEAN /\ free \in BOOLEAN
        /\ count = 1 /\ done = FALSE
Retry == status = 404 /\ missing /\ eligible /\ current /\ free
Next == /\ count' = IF ~done /\ Retry THEN count + 1 ELSE count
        /\ done' = TRUE
        /\ UNCHANGED <<status, missing, eligible, current, free>>
\* P-NOTELOCAL-01
Once == /\ count \in 1..2
        /\ ((count = 2) <=> (done /\ status = 404 /\ missing /\ eligible /\ current /\ free))
====
