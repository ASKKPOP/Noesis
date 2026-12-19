------------------------ MODULE GoalBondEvidence ------------------------
EXTENDS Naturals, FiniteSets

VARIABLES age, complete, standing, outcomes, receipts, originalReceipts, refunded
vars == <<age, complete, standing, outcomes, receipts, originalReceipts, refunded>>

Directions == {"sent", "received"}
Peer(i, n) == ((i - 1) % n) + 1
Receipts(n, peers) == {[id |-> i, peer |-> Peer(i, peers), direction |-> d] : i \in 1..n, d \in Directions}
Count(p, d) == Cardinality({r \in receipts : r.peer = p /\ r.direction = d})
Min(a,b) == IF a < b THEN a ELSE b
Pairs(p) == Min(Count(p, "sent"), Count(p, "received"))
InteractionCount == Pairs(1) + Pairs(2) + Pairs(3)
PeerCount == Cardinality({p \in 1..3 : Pairs(p) > 0})

Init == /\ age \in {1051199, 1051200}
        /\ complete \in BOOLEAN
        /\ standing \in BOOLEAN
        /\ outcomes \in {11, 12}
        /\ \E n \in {11,12}, p \in {2,3} : receipts = Receipts(n,p)
        /\ originalReceipts = receipts
        /\ refunded = FALSE

Refund == /\ ~refunded
          /\ age >= 1051200 /\ complete /\ standing
          /\ outcomes >= 12 /\ InteractionCount >= 12 /\ PeerCount >= 3
          /\ refunded' = TRUE
          /\ UNCHANGED <<age, complete, standing, outcomes, receipts, originalReceipts>>

\* A replay of an acknowledged ID adds no new receipt.
Replay == /\ \E r \in receipts : receipts' = receipts \cup {r}
          /\ UNCHANGED <<age, complete, standing, outcomes, originalReceipts, refunded>>

Next == Refund \/ Replay
Spec == Init /\ [][Next]_vars

\* P-GOALBONDEVID-01
Eligibility == refunded => age >= 1051200 /\ complete /\ standing /\ outcomes >= 12 /\ InteractionCount >= 12 /\ PeerCount >= 3
\* P-GOALBONDEVID-02: each peer contributes no more than either acknowledged direction.
UniqueReceipts == /\ receipts = originalReceipts
                  /\ \A p \in 1..3 : Pairs(p) <= Count(p,"sent") /\ Pairs(p) <= Count(p,"received")
=======================================================================
