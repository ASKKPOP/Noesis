--------------------------- MODULE GoalObligationSelect --------------------------
EXTENDS Naturals, FiniteSets
Methods == {"dueWei","dueLabor","iouWei"}
Ids == {"due1","due2","iou1"}
Rows == [id : Ids, method : Methods, amount : 0..2, own : BOOLEAN, eligible : BOOLEAN]
\* Two ranked candidates: one due and either a later due or an IOU.
DueRows == {r \in Rows : r.id = "due1" /\ r.method = "dueWei"}
OtherRows == {r \in Rows : (r.id = "due2" /\ r.method = "dueLabor") \/
                              (r.id = "iou1" /\ r.method = "iouWei")}
RowSets == {{a,b} : a \in DueRows, b \in OtherRows} \cup {{}}

Ranks == [due1 |-> 1, due2 |-> 2, iou1 |-> 3]
MethodRank == [dueWei |-> 1, dueLabor |-> 2, iouWei |-> 3]
VARIABLES valid, standing, cap, balance, rows, chosen, done
vars == <<valid, standing, cap, balance, rows, chosen, done>>
NoChoice == [id |-> "none", method |-> "dueWei", amount |-> 0, own |-> FALSE, eligible |-> FALSE]
Init ==
  /\ valid \in BOOLEAN /\ standing \in BOOLEAN
  /\ cap \in {[m \in Methods |-> n] : n \in 0..2} /\ balance \in {[m \in Methods |-> n] : n \in 0..2}
  /\ rows \in RowSets
  /\ chosen = NoChoice /\ done = FALSE
Applicable(r) == (r.id = "iou1") = (r.method = "iouWei")
Covered(r) == /\ r.amount > 0 /\ r.amount <= cap[r.method] /\ r.amount <= balance[r.method]
CanPay(r) == /\ Applicable(r) /\ r.own /\ r.eligible /\ Covered(r)
             /\ (r.method # "iouWei" \/ standing)
Eligible == {r \in rows : CanPay(r)}
Earlier(a,b) == Ranks[a.id] < Ranks[b.id] \/
                  (Ranks[a.id] = Ranks[b.id] /\ MethodRank[a.method] < MethodRank[b.method])
Best == {r \in Eligible : ~\E q \in Eligible : Earlier(q,r)}
Select ==
  /\ ~done /\ done' = TRUE
  /\ chosen' = IF valid /\ Best # {} THEN CHOOSE r \in Best : TRUE ELSE NoChoice
  /\ UNCHANGED <<valid, standing, cap, balance, rows>>
Next == Select \/ (done /\ UNCHANGED vars)
Spec == Init /\ [][Next]_vars
TypeOK == /\ valid \in BOOLEAN /\ standing \in BOOLEAN
          /\ cap \in [Methods -> 0..2] /\ balance \in [Methods -> 0..2]
          /\ rows \subseteq Rows /\ chosen \in Rows \cup {NoChoice} /\ done \in BOOLEAN
\* P-GOALDUE-01: invalid snapshots admit no selected row; selected identity is eligible.
SnapshotSafe == chosen # NoChoice => valid /\ chosen \in rows /\ chosen.own /\ chosen.eligible
\* P-GOALDUE-02: the chosen amount fits explicit bounds and has no earlier eligible row.
BudgetAndOrder == chosen # NoChoice => Covered(chosen) /\
  (chosen.method # "iouWei" \/ standing) /\ ~\E q \in Eligible : Earlier(q,chosen)
=============================================================================
