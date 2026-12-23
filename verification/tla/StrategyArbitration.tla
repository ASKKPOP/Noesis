-------------------- MODULE StrategyArbitration --------------------
EXTENDS Naturals
CONSTANT MaxLevel
\* Reliability is abstracted to ordered levels. A verified observation
\* may change one estimate. The ordinary winner includes all score and
\* queue tie breakers. The pair only distinguishes equality of inputs.
VARIABLES ctx, h, d, decision
vars == <<ctx,h,d,decision>>
Strategies == {"habitual","deliberate"}
Levels == 0..MaxLevel
Contexts == [positive : 0..3, reserved : BOOLEAN, sameGoal : BOOLEAN,
             sameExternal : BOOLEAN, raw : {"equal","different","unknown"},
             differentStrategies : BOOLEAN, ordinary : Strategies]
\* MaxLevel+1 represents missing history.
Missing == MaxLevel+1
CanCompare(c,x,y) ==
    /\ ~c.reserved /\ c.positive = 2 /\ c.sameGoal /\ c.sameExternal
    /\ c.raw = "equal" /\ c.differentStrategies
    /\ x # Missing /\ y # Missing /\ x # y
Choose(c,x,y) ==
    IF CanCompare(c,x,y)
    THEN [winner |-> IF x > y THEN "habitual" ELSE "deliberate", attributed |-> TRUE]
    ELSE [winner |-> c.ordinary, attributed |-> FALSE]
Init == /\ ctx \in Contexts /\ h = Missing /\ d = Missing
        /\ decision = Choose(ctx,h,d)
ObserveHabitual == /\ h' \in Levels /\ UNCHANGED <<ctx,d>>
ObserveDeliberate == /\ d' \in Levels /\ UNCHANGED <<ctx,h>>
Next == /\ (ObserveHabitual \/ ObserveDeliberate)
        /\ decision' = Choose(ctx',h',d')
Spec == Init /\ [][Next]_vars
TypeOK == /\ ctx \in Contexts /\ h \in 0..Missing /\ d \in 0..Missing
          /\ decision \in [winner : Strategies, attributed : BOOLEAN]
\* P-ARB-01. Check the full exclusion set independently of the decision.
Attribution == (~decision.attributed) =
    (ctx.reserved \/ ctx.positive # 2 \/ ~ctx.sameGoal \/ ~ctx.sameExternal
     \/ ctx.raw # "equal" \/ ~ctx.differentStrategies \/ h = d
     \/ h \notin Levels \/ d \notin Levels)
Selection == IF decision.attributed
             THEN IF decision.winner = "habitual" THEN h > d ELSE d > h
             ELSE decision.winner = ctx.ordinary
====================================================================
