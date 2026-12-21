----------------------------- MODULE ActivityComparison -----------------------------
EXTENDS Naturals, FiniteSets
CONSTANT MaxTick, MaxAge, BaseSlots, ReceiptIDs
VARIABLES tick, age, slots, seen, estimate, comparedSlots, reserved
vars == <<tick, age, slots, seen, estimate, comparedSlots, reserved>>
Init == /\ tick = 0 /\ age = 0 /\ slots = BaseSlots /\ seen = {} /\ estimate = 5
        /\ comparedSlots = slots /\ reserved = (slots % 10 = 9)
(* P-ACTCOMPARE-01 and P-ACTCOMPARE-02: only a new clock observation earns age. *)
ObserveEligible == /\ tick < MaxTick /\ tick' = tick+1
                   /\ age'=IF age < MaxAge THEN age+1 ELSE age
                   /\ comparedSlots'=slots /\ reserved'=(slots % 10 = 9)
                   /\ UNCHANGED <<slots, seen, estimate>>
ObservePaused == /\ tick < MaxTick /\ tick'=tick+1 /\ comparedSlots'=slots /\ reserved'=FALSE
                 /\ UNCHANGED <<age, slots, seen, estimate>>
ObserveBlocked == /\ tick < MaxTick /\ tick'=tick+1 /\ age'=0 /\ comparedSlots'=slots /\ reserved'=FALSE
                  /\ UNCHANGED <<slots, seen, estimate>>
Duplicate == UNCHANGED vars
Restart == UNCHANGED vars
(* P-ACTCOMPARE-03: receipt and estimate commit as one transition. Estimate is abstracted to count successful receipts. *)
Receipt == /\ \E id \in ReceiptIDs \ seen: seen'=seen \cup {id}
           /\ slots'=slots+1 /\ estimate'=estimate+1
           /\ UNCHANGED <<tick, age, comparedSlots, reserved>>
Replay == /\ seen # {} /\ UNCHANGED vars
Next == ObserveEligible \/ ObservePaused \/ ObserveBlocked \/ Duplicate \/ Restart \/ Receipt \/ Replay
Spec == Init /\ [][Next]_vars
TypeOK == /\ tick \in 0..MaxTick /\ age \in 0..MaxAge /\ slots \in BaseSlots..(BaseSlots+Cardinality(ReceiptIDs))
          /\ seen \subseteq ReceiptIDs /\ estimate \in 5..(5+Cardinality(ReceiptIDs))
          /\ comparedSlots \in BaseSlots..(BaseSlots+Cardinality(ReceiptIDs)) /\ reserved \in BOOLEAN
AgeBound == age <= tick
ExactReceipt == /\ slots = BaseSlots+Cardinality(seen)
                /\ estimate = 5+Cardinality(seen)
ReservedOnlyTenth == reserved => comparedSlots % 10 = 9
=============================================================================
