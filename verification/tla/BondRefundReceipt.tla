------------------------- MODULE BondRefundReceipt -------------------------
EXTENDS Naturals
(* P-BONDRECEIPT-01: eligible exact sponsor refund changes balances once with its own receipt.
   P-BONDRECEIPT-02 slash or legacy zero cannot establish a direct refund.
   P-BONDRECEIPT-03 current locked sponsor membership/standing cannot be stale. *)
CONSTANT Amount
VARIABLES held, treasury, sponsor, receipt, refunded, authorized, active, exiled, observed, roleAtRefund
vars == <<held,treasury,sponsor,receipt,refunded,authorized,active,exiled,observed,roleAtRefund>>
Init == /\ held \in {0,Amount} /\ treasury \in {0,Amount} /\ sponsor = 0 /\ receipt = 0 /\ refunded = FALSE /\ authorized = TRUE
        /\ active=TRUE /\ exiled=FALSE /\ observed=TRUE /\ roleAtRefund=TRUE
Refund(own, exact, eligible) == /\ held = Amount /\ treasury >= Amount /\ own /\ exact /\ eligible /\ observed /\ active /\ ~exiled
    /\ held' = 0 /\ treasury' = treasury - Amount /\ sponsor' = sponsor + Amount
    /\ receipt' = Amount /\ refunded' = TRUE /\ authorized' = own /\ exact /\ eligible
    /\ roleAtRefund' = (active /\ ~exiled)
    /\ UNCHANGED <<active,exiled,observed>>
Slash == /\ held = Amount /\ held' = 0 /\ UNCHANGED <<treasury,sponsor,receipt,refunded,authorized,active,exiled,observed,roleAtRefund>>
ObserveRole == /\ observed'=(active /\ ~exiled) /\ UNCHANGED <<held,treasury,sponsor,receipt,refunded,authorized,active,exiled,roleAtRefund>>
ChangeRole == /\ active'=~active /\ UNCHANGED <<held,treasury,sponsor,receipt,refunded,authorized,exiled,observed,roleAtRefund>>
ChangeExile == /\ exiled'=~exiled /\ UNCHANGED <<held,treasury,sponsor,receipt,refunded,authorized,active,observed,roleAtRefund>>
Next == \/ \E own \in BOOLEAN, exact \in BOOLEAN, eligible \in BOOLEAN: Refund(own,exact,eligible)
        \/ Slash \/ ObserveRole \/ ChangeRole \/ ChangeExile
Spec == Init /\ [][Next]_vars
TypeOK == /\ held \in {0,Amount} /\ treasury \in {0,Amount} /\ sponsor \in {0,Amount} /\ receipt \in {0,Amount}
LockedRole == roleAtRefund
ReceiptExact == /\ (receipt = Amount <=> refunded) /\ sponsor = receipt /\ (refunded => held = 0 /\ authorized)
=============================================================================
