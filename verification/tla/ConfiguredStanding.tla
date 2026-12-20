---- MODULE ConfiguredStanding ----
EXTENDS Naturals
(* P-CASSTANDING-01: an earlier route observation cannot authorize an effect
   after an exile of the currently registered passport in this Grid. The
   InnoDB repeatable-read register range lock serializes that standing change
   with the receipt transaction, including absence of a register row. *)
VARIABLES here, elsewhere, observed, phase, authorized, effect, receipt
vars == <<here, elsewhere, observed, phase, authorized, effect, receipt>>
Init == /\ here = FALSE /\ elsewhere = FALSE /\ observed = FALSE
        /\ phase = "idle" /\ authorized = FALSE /\ effect = FALSE /\ receipt = FALSE
Observe == /\ phase = "idle" /\ observed' = ~here /\ phase' = "observed"
           /\ UNCHANGED <<here, elsewhere, authorized, effect, receipt>>
Exile == /\ phase # "locked" /\ here' = ~here
         /\ UNCHANGED <<elsewhere, observed, phase, authorized, effect, receipt>>
Elsewhere == /\ elsewhere' = ~elsewhere
             /\ UNCHANGED <<here, observed, phase, authorized, effect, receipt>>
Lock == /\ phase = "observed" /\ observed /\ ~here
        /\ phase' = "locked" /\ authorized' = ~here
        /\ UNCHANGED <<here, elsewhere, observed, effect, receipt>>
Commit == /\ phase = "locked" /\ phase' = "done"
          /\ effect' = TRUE /\ receipt' = TRUE
          /\ UNCHANGED <<here, elsewhere, observed, authorized>>
Abort == /\ phase \in {"observed", "locked"} /\ phase' = "done"
         /\ UNCHANGED <<here, elsewhere, observed, authorized, effect, receipt>>
Next == Observe \/ Exile \/ Elsewhere \/ Lock \/ Commit \/ Abort
Spec == Init /\ [][Next]_vars
CurrentStanding == /\ (effect => authorized) /\ (phase = "locked" => ~here)
AtomicReceipt == effect = receipt
====
