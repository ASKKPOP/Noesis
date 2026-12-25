-------------------- MODULE MovementDeadline --------------------
EXTENDS Naturals
CONSTANT Ratings
VARIABLES quote, hard, requested, move, executed, initial, deliberate,
          phase, target, delivered, outcome, count, habitual, winner
vars == <<quote, hard, requested, move, executed, initial, deliberate,
          phase, target, delivered, outcome, count, habitual, winner>>

\* One plan ID, approval at lifetime tick 1. Zero means no optional target
\* or no hard bound. Receipt execution tick 0 predates the grant.
Valid == requested = 0 \/ (move /\ requested > 1 /\ requested >= 1 + quote
                           /\ (hard = 0 \/ requested <= hard))
Choose(h,d) == IF h = d THEN "ordinary" ELSE IF h > d THEN "habitual" ELSE "deliberate"
Learn(h,late) == IF late THEN h - ((h + 9) \div 10)
                 ELSE h + ((10000 - h + 9) \div 10)
Init == /\ quote \in 0..2 /\ hard \in 0..4 /\ requested \in 0..4 /\ move \in BOOLEAN
        /\ executed \in 0..5 /\ initial \in Ratings /\ deliberate \in Ratings
        /\ phase = "new" /\ target = 0 /\ delivered = FALSE /\ outcome = "none"
        /\ count = 0 /\ habitual = initial /\ winner = Choose(initial,deliberate)
Register ==
    /\ phase = "new"
    /\ phase' = IF Valid THEN "granted" ELSE "rejected"
    /\ target' = IF Valid THEN requested ELSE 0
    /\ UNCHANGED <<quote,hard,requested,move,executed,initial,deliberate,
                   delivered,outcome,count,habitual,winner>>
\* Both dispatch and recovery use the stored receipt tick. A missing,
\* ambiguous, stale or mismatched response is never proof of lateness.
Observe(reply) ==
    /\ phase # "new"
    /\ LET verified == phase = "granted" /\ reply = "completed" /\ executed >= 1
           accept == verified /\ count = 0
           late == target # 0 /\ executed > target
       IN /\ delivered' = (delivered \/ verified)
          /\ count' = IF accept THEN count + 1 ELSE count
          /\ outcome' = IF accept THEN IF late THEN "late" ELSE "success" ELSE outcome
          /\ habitual' = IF accept THEN Learn(habitual,late) ELSE habitual
          /\ winner' = Choose(habitual',deliberate)
    /\ UNCHANGED <<quote,hard,requested,move,executed,initial,deliberate,phase,target>>
Next == Register \/ (\E r \in {"completed","mismatch","timeout"} : Observe(r))
Spec == Init /\ [][Next]_vars

\* P-MDEAD-01. A later read cannot move the target or move the execution tick.
Admission == phase # "new" =>
    /\ (phase = "granted") = (requested = 0 \/ (move /\ 1 < requested
         /\ 1 + quote <= requested /\ (hard = 0 \/ hard >= requested)))
    /\ target = IF phase = "granted" THEN requested ELSE 0
Timing == /\ delivered => (Valid /\ executed >= 1)
          /\ (outcome = "late") = (delivered /\ requested > 0 /\ requested < executed)
          /\ (outcome = "success") = (delivered /\ (requested = 0 \/ executed <= requested))
Once == /\ count = IF delivered THEN 1 ELSE 0
        /\ ~delivered => habitual = initial
        /\ outcome = "late" => habitual = (9 * initial) \div 10
        /\ outcome = "success" => habitual = initial + ((10009 - initial) \div 10)
Switch == (outcome = "late" /\ initial > deliberate /\ habitual < deliberate) =>
          winner = "deliberate"
====================================================================
