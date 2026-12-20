--------------------- MODULE ConfiguredPolice ---------------------
EXTENDS Integers
(* P-POLCONFIG-01: dispatch requires current automatic policy, active officer, exact eligible source.
   P-POLCONFIG-02: a durable key may be retried only after exact absence and fresh eligibility;
   a scoped immutable receipt alone acknowledges the one atomic effect. *)
VARIABLES role, eligible, paused, revision, source, law, bound, phase, attempts, effect, observed, exact, authorized, acknowledged
vars == <<role,eligible,paused,revision,source,law,bound,phase,attempts,effect,observed,exact,authorized,acknowledged>>
Init == /\ role \in BOOLEAN /\ eligible \in BOOLEAN /\ paused=FALSE /\ revision=0
        /\ source=0 /\ law=0 /\ bound = <<0,0>> /\ phase="new" /\ attempts=0 /\ effect=0
        /\ observed = -1 /\ exact \in BOOLEAN /\ authorized=TRUE /\ acknowledged=FALSE
Current == role /\ eligible /\ ~paused /\ bound = <<source,law>>
Reserve == /\ phase="new" /\ role /\ eligible /\ ~paused
           /\ bound' = <<source,law>> /\ phase'="pending"
           /\ UNCHANGED <<role,eligible,paused,revision,source,law,attempts,effect,observed,exact,authorized,acknowledged>>
Toggle == /\ revision<2 /\ paused'=~paused /\ revision'=revision+1 /\ observed' = -1
          /\ UNCHANGED <<role,eligible,source,law,bound,phase,attempts,effect,exact,authorized,acknowledged>>
ChangeAuthority == /\ law=0 /\ law'=1 /\ role' \in BOOLEAN /\ observed' = -1
                   /\ UNCHANGED <<eligible,paused,revision,source,bound,phase,attempts,effect,exact,authorized,acknowledged>>
ChangeSource == /\ source=0 /\ source'=1 /\ eligible' \in BOOLEAN /\ observed' = -1
                 /\ UNCHANGED <<role,paused,revision,law,bound,phase,attempts,effect,exact,authorized,acknowledged>>
Absent == /\ phase="pending" /\ effect=0 /\ Current /\ observed'=revision
          /\ UNCHANGED <<role,eligible,paused,revision,source,law,bound,phase,attempts,effect,exact,authorized,acknowledged>>
Dispatch == /\ phase="pending" /\ attempts<2 /\ Current /\ observed=revision /\ effect=0
            /\ attempts'=attempts+1 /\ effect' \in {0,1} /\ phase' \in {"pending","hold"}
            /\ authorized'=Current /\ observed' = -1
            /\ UNCHANGED <<role,eligible,paused,revision,source,law,bound,exact,acknowledged>>
Receipt == /\ phase \in {"pending","hold"} /\ effect=1 /\ exact /\ ~paused
           /\ phase'="done" /\ acknowledged'=TRUE
           /\ UNCHANGED <<role,eligible,paused,revision,source,law,bound,attempts,effect,observed,exact,authorized>>
Next == Reserve \/ Toggle \/ ChangeAuthority \/ ChangeSource \/ Absent \/ Dispatch \/ Receipt
Spec == Init /\ [][Next]_vars
Authority == authorized
ReceiptOnly == (acknowledged => exact /\ effect=1) /\ (phase="done" => acknowledged)
AtMostOnce == effect \in 0..1
=============================================================================
