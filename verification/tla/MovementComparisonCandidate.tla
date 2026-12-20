-------------------- MODULE MovementComparisonCandidate --------------------
EXTENDS Naturals
(* P-MOVPLAN-01 / P-MOVGRID-01: actual current scope, consent, exact source, zero monetary spend, move/tick budgets.
   P-MOVPLAN-02 / P-MOVGRID-02: reserve before synchronous effect, crash holds unknown, exact observed audit receipt only. *)
VARIABLES consent,scope,source,paused,wei,moves,ticks,cost,phase,effect,receipt,slots,ranked,valid,dispatch
vars == <<consent,scope,source,paused,wei,moves,ticks,cost,phase,effect,receipt,slots,ranked,valid,dispatch>>
Init == /\ consent \in BOOLEAN /\ scope \in BOOLEAN /\ source \in BOOLEAN /\ paused \in BOOLEAN
        /\ wei \in 0..1 /\ moves \in 0..1 /\ ticks \in 0..2 /\ cost \in 0..2
        /\ phase="unused" /\ effect=0 /\ receipt=FALSE /\ slots=0 /\ ranked=FALSE /\ valid=TRUE /\ dispatch=FALSE
Eligible == consent /\ scope /\ source /\ ~paused /\ wei=0 /\ moves>=1 /\ ticks>=cost /\ phase="unused"
Compare == /\ ranked'=Eligible /\ valid'=(~ranked' \/ Eligible)
           /\ UNCHANGED <<consent,scope,source,paused,wei,moves,ticks,cost,phase,effect,receipt,slots,dispatch>>
Change == /\ scope' \in BOOLEAN /\ source' \in BOOLEAN /\ paused' \in BOOLEAN /\ ranked'=FALSE
          /\ UNCHANGED <<consent,wei,moves,ticks,cost,phase,effect,receipt,slots,valid,dispatch>>
(* This is a separately authorized prospective Grid operation, never a comparison action. *)
Reserve == /\ Eligible /\ phase'="reserved" /\ ranked'=FALSE
           /\ UNCHANGED <<consent,scope,source,paused,wei,moves,ticks,cost,effect,receipt,slots,valid,dispatch>>
Perform == /\ phase="reserved" /\ consent /\ scope /\ source /\ ~paused /\ wei=0 /\ moves>=1 /\ ticks>=cost /\ effect=0
           /\ phase'="effected" /\ effect'=1 /\ UNCHANGED <<consent,scope,source,paused,wei,moves,ticks,cost,receipt,slots,ranked,valid,dispatch>>
Crash == /\ phase="effected" /\ phase'="unknown" /\ UNCHANGED <<consent,scope,source,paused,wei,moves,ticks,cost,effect,receipt,slots,ranked,valid,dispatch>>
Record == /\ phase="effected" /\ effect=1 /\ phase'="complete" /\ receipt'=TRUE
          /\ UNCHANGED <<consent,scope,source,paused,wei,moves,ticks,cost,effect,slots,ranked,valid,dispatch>>
Observe == /\ phase="complete" /\ receipt /\ slots=0 /\ slots'=1
           /\ UNCHANGED <<consent,scope,source,paused,wei,moves,ticks,cost,phase,effect,receipt,ranked,valid,dispatch>>
Next == Compare \/ Change \/ Reserve \/ Perform \/ Crash \/ Record \/ Observe
Spec == Init /\ [][Next]_vars
Authority == valid /\ (ranked => Eligible)
NoDispatch == ~dispatch
ReceiptOnly == effect \in 0..1 /\ (receipt => effect=1 /\ phase="complete") /\ (slots=1 => receipt) /\ (phase="unknown" => ~receipt)
=============================================================================
