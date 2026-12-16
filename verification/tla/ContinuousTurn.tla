---- MODULE ContinuousTurn ----
EXTENDS Naturals
VARIABLES last, busy, allowed, validTurn, notes, accepted, saved
vars == <<last, busy, allowed, validTurn, notes, accepted, saved>>
Init == /\ last = 0 /\ busy = FALSE /\ allowed = TRUE /\ validTurn = FALSE
        /\ notes = 0 /\ accepted = TRUE /\ saved = TRUE
Start(t) ==
    LET take == allowed /\ ~busy /\ t > last IN
    /\ last' = IF take THEN t ELSE last
    /\ busy' = (busy \/ take)
    /\ validTurn' = (take \/ validTurn)
    /\ accepted' = (take = (allowed /\ ~busy /\ last < t))
    /\ UNCHANGED <<allowed, notes, saved>>
Finish(valid) ==
    /\ busy
    /\ busy' = FALSE
    /\ validTurn' = FALSE
    /\ notes' = IF validTurn /\ valid THEN notes + 1 ELSE notes
    /\ saved' = ((notes' = notes + 1) = (allowed /\ validTurn /\ valid))
    /\ UNCHANGED <<allowed, last, accepted>>
Toggle == /\ allowed' = ~allowed /\ validTurn' = FALSE
          /\ UNCHANGED <<last, busy, notes, accepted, saved>>
Next == (\E t \in 0..4: Start(t)) \/ (\E v \in BOOLEAN: Finish(v)) \/ Toggle
\* P-CONTTURN-01
Single == accepted /\ notes + (IF busy THEN 1 ELSE 0) <= last
\* P-CONTTURN-02
Current == saved
====
