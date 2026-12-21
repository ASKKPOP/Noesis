---- MODULE RuntimeProvenance ----
EXTENDS TLC
VARIABLES signature, canonical, rust, archive, source, venv, base, interpreter, launched, accepted, bad
vars == <<signature,canonical,rust,archive,source,venv,base,interpreter,launched,accepted,bad>>
Init == /\ signature=FALSE /\ canonical=FALSE /\ rust=FALSE /\ archive=FALSE
        /\ source=FALSE /\ venv=FALSE /\ base=FALSE /\ interpreter=FALSE /\ launched=FALSE
        /\ accepted=FALSE /\ bad=FALSE
Change == /\ signature' \in BOOLEAN /\ canonical' \in BOOLEAN /\ rust' \in BOOLEAN
          /\ archive' \in BOOLEAN /\ source' \in BOOLEAN /\ venv' \in BOOLEAN
          /\ base' \in BOOLEAN /\ interpreter' \in BOOLEAN /\ launched' \in BOOLEAN
          /\ accepted'=FALSE /\ UNCHANGED bad
RustCheck == /\ signature /\ canonical /\ rust /\ launched
             /\ accepted'=TRUE /\ bad'=(~signature \/ ~canonical \/ ~rust \/ ~launched)
             /\ UNCHANGED <<signature,canonical,rust,archive,source,venv,base,interpreter,launched>>
PythonCheck == /\ signature /\ canonical /\ archive /\ source /\ venv /\ base /\ interpreter /\ launched
               /\ accepted'=TRUE
               /\ bad'=(~signature \/ ~canonical \/ ~archive \/ ~source \/ ~venv \/ ~base \/ ~interpreter \/ ~launched)
               /\ UNCHANGED <<signature,canonical,rust,archive,source,venv,base,interpreter,launched>>
Next == Change \/ RustCheck \/ PythonCheck
Spec == Init /\ [][Next]_vars
\* P-GOALPROVENANCE-01
Safety == ~bad
====
