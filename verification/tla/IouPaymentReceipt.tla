--------------------------- MODULE IouPaymentReceipt ---------------------------
EXTENDS Naturals, TLC
\* P-IOURECEIPT-01 P-IOURECEIPT-02: one debtor, one creditor, one foreign caller, one IOU,
\* amounts 1..2 and funds sufficient for two payments; a legacy/net end is not a receipt.
VARIABLES amount, settled, paidTick, paidAmount, debtorFunds, creditorFunds, count, caller, observed
vars == <<amount,settled,paidTick,paidAmount,debtorFunds,creditorFunds,count,caller,observed>>
Init == /\ amount \in 1..2 /\ settled = FALSE /\ paidTick = FALSE /\ paidAmount = 0
        /\ debtorFunds = 4 /\ creditorFunds = 0 /\ count = 0
        /\ caller = "none" /\ observed = 0
Pay == /\ ~settled /\ ~paidTick /\ paidAmount = 0 /\ amount > 0 /\ debtorFunds >= amount
       /\ settled' = TRUE /\ paidTick' = TRUE /\ paidAmount' = amount
       /\ debtorFunds' = debtorFunds - amount /\ creditorFunds' = creditorFunds + amount
       /\ count' = count + 1 /\ UNCHANGED <<amount,caller,observed>>
Legacy == /\ ~settled /\ ~paidTick /\ count = 0
          /\ settled' = TRUE /\ paidTick' = TRUE
          /\ UNCHANGED <<amount,paidAmount,debtorFunds,creditorFunds,count,caller,observed>>
Net == /\ ~settled /\ ~paidTick /\ amount' = 0 /\ settled' = TRUE
       /\ UNCHANGED <<paidTick,paidAmount,debtorFunds,creditorFunds,count,caller,observed>>
Mirror == /\ \E value \in 1..2 : /\ amount' = (IF paidTick THEN amount ELSE value)
                                  /\ settled' = (IF paidTick THEN settled ELSE FALSE)
          /\ UNCHANGED <<paidTick,paidAmount,debtorFunds,creditorFunds,count,caller,observed>>
Read == /\ caller' \in {"debtor","creditor","foreign"}
        /\ observed' = (IF caller' = "debtor" /\ paidTick /\ paidAmount > 0 THEN paidAmount ELSE 0)
        /\ UNCHANGED <<amount,settled,paidTick,paidAmount,debtorFunds,creditorFunds,count>>
Next == Pay \/ Legacy \/ Net \/ Mirror \/ Read
Spec == Init /\ [][Next]_vars
TypeOK == /\ amount \in 0..2 /\ settled \in BOOLEAN /\ paidTick \in BOOLEAN /\ paidAmount \in 0..2
          /\ debtorFunds \in 0..4 /\ creditorFunds \in 0..4 /\ count \in 0..4
          /\ caller \in {"none","debtor","creditor","foreign"} /\ observed \in 0..2
\* Receipt disclosure is independently checked against the actual payment ledger.
PrivateReceipt == observed > 0 => caller = "debtor" /\ paidTick /\ count = 1 /\ observed = paidAmount
PaidImmutable == paidAmount > 0 => settled /\ paidTick /\ amount = paidAmount /\ creditorFunds = paidAmount /\ count = 1
Conserved == debtorFunds + creditorFunds = 4 /\ count <= 1
=============================================================================
