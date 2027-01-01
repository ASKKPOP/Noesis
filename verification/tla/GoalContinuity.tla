----------------------- MODULE GoalContinuity -----------------------
EXTENDS Naturals, Sequences, FiniteSets
CONSTANT Goals, Keys, Window
\* Keys are normalized descriptions. Both terminal statuses enter the same history.
VARIABLES pending, recent, valid
vars == <<pending, recent, valid>>
Init == /\ pending = [g \in Goals |-> {}]
        /\ recent = [g \in Goals |-> <<>>]
        /\ valid = TRUE
Items(seq) == {seq[i] : i \in DOMAIN seq}
Add(out, seen, k) == IF k \in seen \cup Items(out) THEN out ELSE Append(out, k)
Plan(g, a, b) ==
    LET history == Items(recent[g])
        first == Add(<<>>, history, a)
        batch == IF pending[g] # {} THEN <<>> ELSE Add(first, history, b)
        expected == IF pending[g] = {} THEN {a,b} \ history ELSE {}
    IN /\ pending' = [pending EXCEPT ![g] = @ \cup Items(batch)]
       /\ valid' = (Items(batch) = expected /\ Len(batch) = Cardinality(expected))
       /\ UNCHANGED recent
Finish(g, k) ==
    /\ k \in pending[g]
    /\ pending' = [pending EXCEPT ![g] = @ \ {k}]
    /\ recent' = [recent EXCEPT ![g] = IF Len(@) = Window THEN <<k>> \o SubSeq(@, 1, Window - 1) ELSE <<k>> \o @]
    /\ UNCHANGED valid
Next == \E g \in Goals : (\E a, b \in Keys : Plan(g, a, b)) \/ (\E k \in Keys : Finish(g, k))
Spec == Init /\ [][Next]_vars
TypeOK == /\ pending \in [Goals -> SUBSET Keys]
          /\ recent \in [Goals -> Seq(Keys)]
          /\ valid \in BOOLEAN
\* P-GOALCONT-01. A plan emits exactly one copy of each eligible proposal.
PlanSafe == valid /\ \A g \in Goals :
    Len(recent[g]) <= Window /\ pending[g] \cap Items(recent[g]) = {}
=====================================================================
