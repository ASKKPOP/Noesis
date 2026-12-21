---- MODULE Stage0PairDeploy ----
EXTENDS Naturals
(* P-PAIRDEPLOY-01. Preserve backup until the pair commits and restore on failure. *)
VARIABLES prior, runtime, backup, phase
vars == <<prior,runtime,backup,phase>>
Init == /\ prior \in BOOLEAN /\ runtime=(IF prior THEN "old" ELSE "none") /\ backup=FALSE /\ phase="ready"
Swap == /\ phase="ready" /\ phase'="swapped" /\ backup'=prior /\ runtime'="new" /\ UNCHANGED prior
Fail == /\ phase="swapped" /\ phase'="failed" /\ runtime'=(IF backup THEN "old" ELSE "none") /\ backup'=FALSE /\ UNCHANGED prior
Commit == /\ phase="swapped" /\ phase'="committed" /\ UNCHANGED <<prior,runtime,backup>>
Archive == /\ phase="committed" /\ backup'=FALSE /\ UNCHANGED <<prior,runtime,phase>>
Next == Swap \/ Fail \/ Commit \/ Archive
Spec == Init /\ [][Next]_vars
Restored == /\ (phase="swapped" => backup=prior) /\ (phase="failed" => runtime=(IF prior THEN "old" ELSE "none")) /\ (phase="committed" => runtime="new")
====
