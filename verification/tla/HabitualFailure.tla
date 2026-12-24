-------------------- MODULE HabitualFailure --------------------
EXTENDS Naturals
CONSTANT Ratings
VARIABLES initial, deliberate, admitted, phase, result, receipt, delivered, learned, habitual, winner
vars == <<initial, deliberate, admitted, phase, result, receipt, delivered, learned, habitual, winner>>
\* One operation. All inputs other than strategy estimates are matched on
\* the next ordinary comparison. Equal estimates use ordinary ranking.
Choose(h,d) == IF h = d THEN "ordinary" ELSE IF h > d THEN "habitual" ELSE "deliberate"
Drop(h) == h - ((h + 9) \div 10)
Gate == [authorized : BOOLEAN, sameScope : BOOLEAN, full : BOOLEAN, certain : BOOLEAN]
Init == /\ initial \in Ratings /\ deliberate \in Ratings /\ admitted \in BOOLEAN
        /\ phase = "admission" /\ result \in Gate
        /\ receipt = FALSE /\ delivered = FALSE /\ learned = 0 /\ habitual = initial
        /\ winner = Choose(initial,deliberate)
Perform ==
    /\ phase = "admission"
    /\ phase' = "recovery"
    /\ receipt' = (admitted /\ result.authorized /\ result.sameScope /\ result.full /\ result.certain)
    /\ UNCHANGED <<initial, deliberate, admitted, result, delivered, learned, habitual, winner>>
\* A timeout does not settle the outcome. A later lookup can supply the
\* original receipt. Duplicate and malformed reads cannot introduce a loss.
Observe(reply) ==
    /\ phase = "recovery"
    /\ delivered' = (delivered \/ (receipt /\ reply = "exact"))
    /\ LET accept == receipt /\ reply = "exact" /\ learned = 0
       IN /\ learned' = IF accept THEN learned + 1 ELSE learned
          /\ habitual' = IF accept THEN Drop(habitual) ELSE habitual
          /\ winner' = Choose(habitual',deliberate)
    /\ UNCHANGED <<initial, deliberate, admitted, phase, result, receipt>>
Next == Perform \/ (\E r \in {"exact","mismatch","timeout"} : Observe(r))
Spec == Init /\ [][Next]_vars
TypeOK == /\ initial \in Ratings /\ deliberate \in Ratings /\ admitted \in BOOLEAN
          /\ result \in Gate /\ phase \in {"admission","recovery"}
          /\ receipt \in BOOLEAN /\ delivered \in BOOLEAN /\ learned \in 0..1 /\ habitual \in 0..10000
          /\ winner \in {"ordinary","habitual","deliberate"}
\* P-HFAIL-01
Authentic == receipt = (phase = "recovery" /\ admitted /\ result.full
                           /\ result.sameScope /\ result.authorized /\ result.certain)
Once == /\ (learned = 1) = delivered
        /\ delivered => receipt
        /\ habitual = IF learned = 0 THEN initial ELSE (9 * initial) \div 10
        /\ (learned = 1 /\ initial > 0) => habitual < initial
Switch == (learned = 1 /\ initial > deliberate /\ habitual < deliberate) => winner = "deliberate"
====================================================================
