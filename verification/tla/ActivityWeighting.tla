-------------------------- MODULE ActivityWeighting --------------------------
EXTENDS Naturals, Integers, FiniteSets, TLC

\* P-ACTWEIGHT-01..04. Two plans, two sources, two receipt ids, two slot
\* positions (ordinary and tenth), and signed score representatives. Ranking,
\* evidence and learning each have a separate mode to make the bounded model small.
VARIABLE s
Plans == {1, 2}
Sources == {1, 2}
ReceiptIds == {1, 2}
UnitSamples == {0, 5000, 10000}
Score(g,e,u,m,a,c) == 35*g + 25*e + 20*u + 10*m + 10*a - 10*c
ScoreBounded == \A g,e,u,m,a,c \in UnitSamples :
    Score(g,e,u,m,a,c) >= -100000 /\ Score(g,e,u,m,a,c) <= 1000000

RankStart == {[mode |-> "rank", paused |-> paused, allowed |-> allowed,
               scores |-> scores, age |-> age, slot |-> slot, chosen |-> 0,
               previewed |-> FALSE] : paused \in BOOLEAN, allowed \in SUBSET Plans,
               scores \in [Plans -> {-10, 0, 10, 100}], age \in [Plans -> 0..2], slot \in {8,9}}
EvidenceStart == [mode |-> "evidence", signals |-> {}, known |-> FALSE, previewed |-> FALSE]
LearningStart == [mode |-> "learning", seen |-> {}, estimate |-> 5, applied |-> [i \in ReceiptIds |-> 0]]
Init == s \in RankStart \cup {EvidenceStart, LearningStart}

Eligible(r) == IF r.paused THEN {} ELSE {p \in r.allowed : r.scores[p] > 0}
Older(r, p, q) == r.age[p] > r.age[q] \/ (r.age[p] = r.age[q] /\ p < q)
Better(r, p, q) == IF r.slot = 9 THEN Older(r,p,q)
                  ELSE r.scores[p] > r.scores[q] \/ (r.scores[p] = r.scores[q] /\ Older(r,p,q))
Winner(r) == IF Eligible(r) = {} THEN 0 ELSE
    CHOOSE p \in Eligible(r) : \A q \in Eligible(r) : p = q \/ Better(r,p,q)
Preview == /\ s.mode = "rank" /\ ~s.previewed
           /\ s' = [s EXCEPT !.chosen = Winner(s), !.previewed = TRUE]

\* Source identity is the first component, value and precision the second/third.
SignalTypes == Sources \X {0,1} \X {0,1}
Conflict(signals) == \E a,b \in signals : a[1] = b[1] /\ a # b
HasPrecision(signals) == \E v \in signals : v[3] > 0
Observe == /\ s.mode = "evidence" /\ ~s.previewed /\ Cardinality(s.signals) < 3
           /\ \E signal \in SignalTypes : s' = [s EXCEPT !.signals = @ \cup {signal}]
EvidencePreview == /\ s.mode = "evidence" /\ ~s.previewed
                   /\ s' = [s EXCEPT !.known = ~Conflict(s.signals) /\ HasPrecision(s.signals), !.previewed = TRUE]

\* Small-scale 90/10 step, rounded toward target (distance <= 10).
Toward(n,t) == IF n = t THEN n ELSE IF n < t THEN n + 1 ELSE n - 1
Learn == /\ s.mode = "learning"
         /\ \E id \in ReceiptIds, outcome \in {"pending","success","failure"} :
            IF id \in s.seen \/ outcome = "pending" THEN s' = s
            ELSE s' = [s EXCEPT !.seen = @ \cup {id},
                                   !.estimate = Toward(@, IF outcome = "success" THEN 10 ELSE 0),
                                   !.applied[id] = @ + 1]
Decay == /\ s.mode = "learning" /\ s' = [s EXCEPT !.estimate = Toward(@,5)]
Next == Preview \/ Observe \/ EvidencePreview \/ Learn \/ Decay
Spec == Init /\ [][Next]_s
TypeOK == CASE s.mode = "rank" -> s.chosen \in Plans \cup {0} /\ s.slot \in {8,9}
               [] s.mode = "evidence" -> s.signals \subseteq SignalTypes /\ s.known \in BOOLEAN
               [] s.mode = "learning" -> s.seen \subseteq ReceiptIds /\ s.estimate \in 0..10
               [] OTHER -> FALSE
\* P-ACTWEIGHT-01 P-ACTWEIGHT-02: positive, eligible, deterministic selection. Pure preview cannot consume a slot.
NoInvalidSelection == s.mode = "rank" /\ s.previewed =>
    IF s.chosen = 0 THEN Eligible(s) = {} ELSE ~s.paused /\ s.chosen \in s.allowed /\ s.scores[s.chosen] > 0
FairSelection == s.mode = "rank" /\ s.previewed /\ s.chosen # 0 =>
    \A q \in Eligible(s) : q = s.chosen \/ Better(s,s.chosen,q)
\* P-ACTWEIGHT-03: duplicates are set insertions, conflicting sources or no precision leave unknown.
KnownOnly == s.mode = "evidence" /\ s.previewed =>
    s.known = (~Conflict(s.signals) /\ HasPrecision(s.signals))
\* P-ACTWEIGHT-04: applied counts match exact receipt ledger and never grow twice.
EachReceiptOnce == s.mode = "learning" =>
    \A id \in ReceiptIds : s.applied[id] = (IF id \in s.seen THEN 1 ELSE 0)
=============================================================================
