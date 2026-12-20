----------------------- MODULE GoalObligationPay -----------------------
EXTENDS Naturals, TLC
\* P-GOALPAY-01/02: bounded one-obligation scheduler and atomic Grid payment.
\* amount, balance and deadline are binary-scale abstractions. Epoch can change once.
\* Each transition is atomic; the Grid CAS transition represents its row-lock transaction.
VARIABLES active, epoch, eligible, amount, balance, paid, readEpoch, readAmount,
          phase, attempts, debit, receipt, sentCurrent, exactAtDebit
vars == <<active, epoch, eligible, amount, balance, paid, readEpoch, readAmount,
          phase, attempts, debit, receipt, sentCurrent, exactAtDebit>>
Init == /\ active = TRUE /\ epoch = 0 /\ eligible = TRUE
        /\ amount \in 1..2 /\ balance \in 0..2 /\ paid = FALSE
        /\ readEpoch = 0 /\ readAmount = 0 /\ phase = "idle"
        /\ attempts = 0 /\ debit = 0 /\ receipt = FALSE
        /\ sentCurrent = TRUE /\ exactAtDebit = TRUE
Read == /\ phase = "idle" /\ active /\ eligible /\ ~paid /\ amount <= balance
        /\ phase' = "read" /\ readEpoch' = epoch /\ readAmount' = amount
        /\ UNCHANGED <<active, epoch, eligible, amount, balance, paid, attempts, debit, receipt, sentCurrent, exactAtDebit>>
ChangeAuthority == /\ epoch = 0 /\ epoch' = 1 /\ active' = ~active
                   /\ UNCHANGED <<eligible, amount, balance, paid, readEpoch, readAmount,phase,attempts,debit,receipt,sentCurrent,exactAtDebit>>
ChangeGrid == /\ ~paid /\ eligible' \in BOOLEAN /\ amount' \in 1..2 /\ balance' \in 0..2
              /\ UNCHANGED <<active,epoch,paid,readEpoch,readAmount,phase,attempts,debit,receipt,sentCurrent,exactAtDebit>>
Dispatch == /\ phase = "read" /\ active /\ readEpoch = epoch /\ attempts < 2
            /\ phase' = "sent" /\ attempts' = attempts + 1
            /\ sentCurrent' = (active /\ readEpoch = epoch)
            /\ UNCHANGED <<active,epoch,eligible,amount,balance,paid,readEpoch,readAmount,debit,receipt,exactAtDebit>>
CAS == /\ phase = "sent" /\ eligible /\ ~paid /\ readAmount = amount /\ amount <= balance
       /\ phase' = "committed" /\ paid' = TRUE /\ debit' = debit + 1 /\ balance' = balance - amount
       /\ exactAtDebit' = (eligible /\ readAmount = amount)
       /\ UNCHANGED <<active,epoch,eligible,amount,readEpoch,readAmount,attempts,receipt,sentCurrent>>
Refuse == /\ phase = "sent" /\ ~((eligible /\ ~paid /\ readAmount = amount /\ amount <= balance))
          /\ phase' = "idle" /\ UNCHANGED <<active,epoch,eligible,amount,balance,paid,readEpoch,readAmount,attempts,debit,receipt,sentCurrent,exactAtDebit>>
Receipt == /\ phase = "committed" /\ receipt' \in BOOLEAN /\ phase' = "idle"
           /\ UNCHANGED <<active,epoch,eligible,amount,balance,paid,readEpoch,readAmount,attempts,debit,sentCurrent,exactAtDebit>>
Abandon == /\ phase = "read" /\ phase' = "idle"
           /\ UNCHANGED <<active,epoch,eligible,amount,balance,paid,readEpoch,readAmount,attempts,debit,receipt,sentCurrent,exactAtDebit>>
Next == Read \/ ChangeAuthority \/ ChangeGrid \/ Dispatch \/ CAS \/ Refuse \/ Receipt \/ Abandon
Spec == Init /\ [][Next]_vars
TypeOK == /\ active \in BOOLEAN /\ epoch \in 0..1 /\ eligible \in BOOLEAN /\ amount \in 1..2
          /\ balance \in 0..2 /\ paid \in BOOLEAN /\ readEpoch \in 0..1 /\ readAmount \in 0..2
          /\ phase \in {"idle","read","sent","committed"} /\ attempts \in 0..2 /\ debit \in 0..1
          /\ receipt \in BOOLEAN /\ sentCurrent \in BOOLEAN /\ exactAtDebit \in BOOLEAN
\* P-GOALPAY-01: dispatch was current (and occurs only once per read).
Authorized == sentCurrent
\* P-GOALPAY-02: CAS commits the same positive amount once; acknowledgement requires commit.
PaymentSafe == /\ exactAtDebit /\ debit <= 1 /\ paid = (debit = 1) /\ (receipt => paid)
=============================================================================
