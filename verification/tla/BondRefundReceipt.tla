------------------------- MODULE BondRefundReceipt -------------------------
EXTENDS Naturals
(* P-BONDRECEIPT-01: eligible exact sponsor refund changes balances once with its own receipt.
   P-BONDRECEIPT-02 slash or legacy zero cannot establish a direct refund. *)
CONSTANT Amount
VARIABLES held, treasury, sponsor, receipt, refunded, authorized
vars == <<held,treasury,sponsor,receipt,refunded,authorized>>
Init == /\ held \in {0,Amount} /\ treasury \in {0,Amount} /\ sponsor = 0 /\ receipt = 0 /\ refunded = FALSE /\ authorized = TRUE
Refund(own, exact, eligible) == /\ held = Amount /\ treasury >= Amount /\ own /\ exact /\ eligible
    /\ held' = 0 /\ treasury' = treasury - Amount /\ sponsor' = sponsor + Amount
    /\ receipt' = Amount /\ refunded' = TRUE /\ authorized' = own /\ exact /\ eligible
Slash == /\ held = Amount /\ held' = 0 /\ UNCHANGED <<treasury,sponsor,receipt,refunded,authorized>>
Next == \/ \E own \in BOOLEAN, exact \in BOOLEAN, eligible \in BOOLEAN: Refund(own,exact,eligible)
        \/ Slash
Spec == Init /\ [][Next]_vars
TypeOK == /\ held \in {0,Amount} /\ treasury \in {0,Amount} /\ sponsor \in {0,Amount} /\ receipt \in {0,Amount}
ReceiptExact == /\ (receipt = Amount <=> refunded) /\ sponsor = receipt /\ (refunded => held = 0 /\ authorized)
=============================================================================
