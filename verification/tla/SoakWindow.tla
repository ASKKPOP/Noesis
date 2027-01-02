-------------------------- MODULE SoakWindow --------------------------
EXTENDS Naturals
CONSTANTS Duration, Limit, Times, Gaps
VARIABLES elapsed, maxGap, passed, healthy, finalOK, verdict
vars == <<elapsed, maxGap, passed, healthy, finalOK, verdict>>
Init == /\ elapsed=0 /\ maxGap=0 /\ passed=TRUE /\ healthy=TRUE /\ finalOK=FALSE /\ verdict=FALSE
TypeOK == /\ elapsed \in Times /\ maxGap \in Gaps
          /\ passed \in BOOLEAN /\ healthy \in BOOLEAN /\ finalOK \in BOOLEAN /\ verdict \in BOOLEAN
\* Boundary abstraction. Elapsed is monotone, gaps summarize each interval.
Checkpoint(t,g,ok) ==
    /\ t>=elapsed
    /\ elapsed'=t /\ maxGap'=(IF maxGap>g THEN maxGap ELSE g)
    /\ passed'=(passed /\ ok) /\ healthy'=(healthy /\ ok /\ g<=Limit)
    /\ finalOK'=FALSE /\ verdict'=FALSE
Complete(recall,skill,integrity) ==
    /\ finalOK'=(recall /\ skill /\ integrity)
    /\ verdict'=(elapsed>=Duration /\ maxGap>0 /\ maxGap<=Limit /\ passed /\ recall /\ skill /\ integrity)
    /\ UNCHANGED <<elapsed,maxGap,passed,healthy>>
Next == (\E t \in Times, g \in Gaps, ok \in BOOLEAN : Checkpoint(t,g,ok))
        \/ (\E a,b,c \in BOOLEAN : Complete(a,b,c))
Spec == Init /\ [][Next]_vars
\* P-SOAK-23
Continuous == (healthy=(passed /\ maxGap<=Limit)) /\ (verdict = (healthy /\ elapsed>=Duration /\ maxGap>0 /\ finalOK))
=======================================================================
