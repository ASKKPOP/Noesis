---- MODULE WeightedDispatch ----
EXTENDS Naturals
(* P-WEIGHTDISPATCH-01. A selected outgoing operation reserves its exact key.
   An unknown result cannot substitute another key; a receipt clears only its own key. *)
CONSTANT Keys
VARIABLES selected, pending, sent, cleared, previousPending, receiptKey
vars == <<selected,pending,sent,cleared,previousPending,receiptKey>>
Init == /\ selected=0 /\ pending=0 /\ sent=0 /\ cleared=FALSE /\ previousPending=0 /\ receiptKey=0
Select == \E key \in Keys \cup {0}: /\ selected'=key /\ sent'=0 /\ cleared'=FALSE /\ UNCHANGED <<pending,previousPending,receiptKey>>
Reserve == \E key \in Keys: /\ key=selected /\ pending \in {0,key} /\ pending'=key /\ previousPending'=pending /\ sent'=key /\ cleared'=FALSE /\ UNCHANGED <<selected,receiptKey>>
Receipt == \E key \in Keys: /\ receiptKey'=key /\ previousPending'=pending /\ pending'=(IF pending=key THEN 0 ELSE pending) /\ cleared'=(pending=key) /\ sent'=0 /\ UNCHANGED selected
Next == Select \/ Reserve \/ Receipt
Spec == Init /\ [][Next]_vars
TypeOK == /\ selected \in Keys \cup {0} /\ pending \in Keys \cup {0} /\ sent \in Keys \cup {0} /\ previousPending \in Keys \cup {0} /\ receiptKey \in Keys \cup {0} /\ cleared \in BOOLEAN
Exact == /\ (sent # 0 => (sent=selected /\ pending=sent /\ previousPending \in {0,sent}))
         /\ (cleared => (previousPending=receiptKey /\ pending=0))
====
