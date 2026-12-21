------------------------ MODULE AdaptiveBrainWeighting ------------------------
EXTENDS Naturals, FiniteSets, Sequences
CONSTANTS ReceiptIds, Goals, Methods
VARIABLES receipts, learned, edges
vars == <<receipts, learned, edges>>

Unit == 0..10000
Neutral == 5000
Strategies == {"habitual", "deliberate"}
Outcomes == {0,10000}
MethodStrategy(m) == IF m = "review_plan" THEN "deliberate" ELSE "habitual"
AssociationKeys == Goals \X Methods
Receipt == [id: ReceiptIds, goal: Goals, method: Methods, outcome: Outcomes]
GoalNode(g) == <<"goal",g>>
StrategyNode(s) == <<"strategy",s>>
MethodNode(m) == <<"method",m>>
OutcomeNode(o) == <<"outcome",o>>
EdgeSet == {<<GoalNode(g), StrategyNode(s)>> : g \in Goals, s \in Strategies}
           \cup {<<StrategyNode(MethodStrategy(m)), MethodNode(m)>> : m \in Methods}
           \cup {<<MethodNode(m), OutcomeNode(o)>> : m \in Methods, o \in Outcomes}
Path(r) == {<<GoalNode(r.goal), StrategyNode(MethodStrategy(r.method))>>,
            <<StrategyNode(MethodStrategy(r.method)),MethodNode(r.method)>>,
            <<MethodNode(r.method),OutcomeNode(r.outcome)>>}
Toward(x,y) == IF x <= y THEN x+(y-x+9)\div 10 ELSE x-(x-y+9)\div 10
EmptyLearned == [method |-> [m \in Methods |-> Neutral],
                 strategy |-> [s \in Strategies |-> Neutral],
                 association |-> [k \in AssociationKeys |-> Neutral],
                 count |-> [m \in Methods |-> 0],
                 active |-> {}]
Learn(l,r) ==
    [method |-> [l.method EXCEPT ![r.method] = Toward(@,r.outcome)],
     strategy |-> [l.strategy EXCEPT ![MethodStrategy(r.method)] = Toward(@,r.outcome)],
     association |-> [k \in AssociationKeys |->
        IF k = <<r.goal,r.method>> THEN Toward(l.association[k],r.outcome)
        ELSE IF k \in l.active /\ k[1] = r.goal THEN Toward(l.association[k],Neutral)
        ELSE l.association[k]],
     count |-> [l.count EXCEPT ![r.method] = @+1],
     active |-> l.active \cup {<<r.goal,r.method>>}]
RECURSIVE Replay(_)
Replay(rs) == IF Len(rs)=0 THEN EmptyLearned
             ELSE Learn(Replay(SubSeq(rs,1,Len(rs)-1)),rs[Len(rs)])

Init == /\ receipts = <<>> /\ learned = EmptyLearned /\ edges = [e \in EdgeSet |-> 0]
Receive == \E r \in Receipt, verified \in BOOLEAN :
    IF verified /\ \A i \in 1..Len(receipts): receipts[i].id # r.id
    THEN /\ receipts' = Append(receipts,r)
         /\ learned' = Learn(learned,r)
         /\ edges' = [e \in EdgeSet |-> edges[e]+(IF e \in Path(r) THEN 1 ELSE 0)]
    ELSE UNCHANGED vars
Next == Receive
Spec == Init /\ [][Next]_vars

TypeOK == /\ receipts \in Seq(Receipt)
          /\ Len(receipts) <= Cardinality(ReceiptIds)
          /\ learned.method \in [Methods -> Unit]
          /\ learned.strategy \in [Strategies -> Unit]
          /\ learned.association \in [AssociationKeys -> Unit]
          /\ learned.active \subseteq AssociationKeys
          /\ learned.count \in [Methods -> 0..Cardinality(ReceiptIds)]
          /\ edges \in [EdgeSet -> 0..Cardinality(ReceiptIds)]

\* P-BRAINWEIGHT-01. At the input boundary rawConflict and rawPrecision
\* summarize distinct-source validation and sum of current observation precision.
\* A valid single observation is sufficient to check the bounded weighted mean.
Samples == {0,2500,5000,7500,10000}
Min(a,b) == IF a <= b THEN a ELSE b
PriorWeight(count) == 1+Min(count,4)
\* TLC uses signed integers. Raw precision 0..2 and method estimate <=10000
\* give scaled precision <=10, so u32 saturation cannot occur in this model.
ObservationWeight(rawPrecision,method) == rawPrecision*(1+method\div 2500)
Calibrate(conflict,rawPrecision,value,method,association,count) ==
    IF conflict \/ rawPrecision=0 THEN "unknown"
    ELSE LET op == ObservationWeight(rawPrecision,method)
             pp == PriorWeight(count)
         IN (value*op+association*pp)\div(op+pp)
CalibrationSafe == \A conflict \in BOOLEAN, p \in 0..2, x,m,a \in Samples, n \in 0..5:
    LET result == Calibrate(conflict,p,x,m,a,n) IN
        IF conflict \/ p=0 THEN result="unknown"
        ELSE result \in Unit /\ Min(x,a) <= result /\ result <= IF x >= a THEN x ELSE a

\* P-BRAINWEIGHT-02. At equal learned base, more uncertainty can only weaken
\* habitual influence and strengthen deliberate influence. The actual outer
\* scheduler guard is independent of this score.
Base(m,a,s) == (m+a+s)\div 3
Habitual(base,support) == (base*support)\div 10000
Deliberate(base,support) == base+((10000-base)*(10000-support))\div 20000
GuardedScore(allowed,score) == IF allowed THEN score ELSE 0
StrategySafe == \A m,a,s,x,y \in Samples :
    LET b == Base(m,a,s) IN
    /\ Habitual(b,x) \in Unit /\ Deliberate(b,x) \in Unit
    /\ (x <= y => Habitual(b,x)<=Habitual(b,y) /\ Deliberate(b,y)<=Deliberate(b,x))
    /\ GuardedScore(FALSE,Habitual(b,x))=0 /\ GuardedScore(FALSE,Deliberate(b,x))=0

\* P-BRAINWEIGHT-03. Each active value must be the deterministic replay of the
\* exact ordered, unique journal. Pending and conflicting repeated IDs stutter.
ReceiptOnce == /\ Cardinality({receipts[i].id : i \in 1..Len(receipts)})=Len(receipts)
               /\ learned=Replay(receipts)
               /\ \A m \in Methods: learned.count[m]=Cardinality({i \in 1..Len(receipts): receipts[i].method=m})

\* Audit the last accepted receipt against its previous journal prefix.  This
\* guards the update rule independently of the replay projection itself.
LastLearningEffect == IF Len(receipts)=0 THEN learned=EmptyLearned
    ELSE LET r == receipts[Len(receipts)]
             before == Replay(SubSeq(receipts,1,Len(receipts)-1))
         IN /\ learned.method[r.method]=Toward(before.method[r.method],r.outcome)
            /\ learned.strategy[MethodStrategy(r.method)]=Toward(before.strategy[MethodStrategy(r.method)],r.outcome)
            /\ \A k \in AssociationKeys:
                IF k = <<r.goal,r.method>> THEN learned.association[k]=Toward(before.association[k],r.outcome)
                ELSE IF k \in before.active /\ k[1]=r.goal THEN learned.association[k]=Toward(before.association[k],Neutral)
                ELSE learned.association[k]=before.association[k]

\* P-BRAINWEIGHT-04. Every path contributes one count to each of its edges;
\* all other edges are unchanged. Weight is the edge's conditional outgoing ratio.
\* Sum by receipt index so multiple receipts to the same edge are not collapsed.
Outgoing(node) == Cardinality({i \in 1..Len(receipts): \E e \in Path(receipts[i]): e[1]=node})
EdgeWeight(e) == IF Outgoing(e[1])=0 THEN 0 ELSE (10000*edges[e])\div Outgoing(e[1])
GraphSafe == \A e \in EdgeSet:
    /\ edges[e]=Cardinality({i \in 1..Len(receipts): e \in Path(receipts[i])})
    /\ EdgeWeight(e) \in Unit
=============================================================================
