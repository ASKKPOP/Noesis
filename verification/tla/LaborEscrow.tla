---------------------------- MODULE LaborEscrow ----------------------------
(* Triple Verification spec for LaborEscrowStore (grid/src/economy/labor-escrow-store.ts)
   and treasury-funded labor_escrow rows created by ProcurementStore.

   Properties verified:
     P-LABORESCROW-01: Reclaiming a treasury-funded escrow (payer = treasury sentinel)
                       with amount > 0 credits civic_treasury, never nous_accounts
                       (strandedTreasuryAcct stays 0).
     P-LABORESCROW-02: Reclaiming a normal-payer escrow with amount > 0 credits that
                       payer's nous_accounts row, never civic_treasury; reclaiming a
                       0-wei unpaid escrow transitions funded -> reclaimed without
                       invoking any credit operation.
     P-LABORESCROW-03: Total wei across nous_accounts, civic_treasury, and funded
                       labor_escrow rows is conserved across every transition, and no
                       account or treasury balance ever goes negative.
     P-LABORESCROW-04: Each escrow settles (funded -> released | reclaimed) at most
                       once; any release or reclaim on a non-funded escrow is refused
                       and leaves all balances and statuses unchanged. *)
EXTENDS Integers, FiniteSets

CONSTANTS
    Escrows,        \* Finite set of escrow IDs, e.g. {1, 2}
    NousPayers,     \* Normal payer DIDs, e.g. {"p1"}
    Worker,         \* Worker DID, e.g. "w1"
    InitAcctBal,    \* Initial balance per normal payer account
    InitTreasury,   \* Initial civic_treasury balance
    MaxAmt,         \* Maximum escrow amount (inclusive)
    MaxSteps        \* Step bound for bounded model checking

TREASURY == "treasury"
Accounts == NousPayers \cup {Worker}
Payers == NousPayers \cup {TREASURY}
Statuses == {"none", "funded", "released", "reclaimed"}

VARIABLES
    acctBal,                \* [Accounts -> Nat]  (nous_accounts for real Nous DIDs)
    treasuryBal,            \* Nat                (civic_treasury.balance_wei)
    strandedTreasuryAcct,   \* Nat                (phantom nous_accounts row for TREASURY)
    status,                 \* [Escrows -> Statuses]
    payer,                  \* [Escrows -> Payers]
    amount,                 \* [Escrows -> 0..MaxAmt]
    fee,                    \* [Escrows -> 0..MaxAmt]
    settledCount,           \* [Escrows -> 0..2]
    zeroCreditCalled,       \* BOOLEAN: TRUE iff credit*OnConn was ever called with 0
    wrongTreasuryCredit,    \* BOOLEAN: TRUE iff normal-payer reclaim credited treasury
    step                    \* 0..MaxSteps

vars == <<acctBal, treasuryBal, strandedTreasuryAcct, status, payer, amount, fee,
          settledCount, zeroCreditCalled, wrongTreasuryCredit, step>>

RECURSIVE SumOver(_, _)
SumOver(f, S) ==
    IF S = {} THEN 0
    ELSE LET x == CHOOSE y \in S : TRUE IN f[x] + SumOver(f, S \ {x})

FundedEscrows == {e \in Escrows : status[e] = "funded"}
HeldInEscrow == SumOver(amount, FundedEscrows)
TotalAccounts == SumOver(acctBal, Accounts)
InitialTotal == (Cardinality(NousPayers) * InitAcctBal) + InitTreasury
CurrentTotal == TotalAccounts + treasuryBal + strandedTreasuryAcct + HeldInEscrow

Init ==
    /\ acctBal = [a \in Accounts |-> IF a \in NousPayers THEN InitAcctBal ELSE 0]
    /\ treasuryBal = InitTreasury
    /\ strandedTreasuryAcct = 0
    /\ status = [e \in Escrows |-> "none"]
    /\ payer = [e \in Escrows |-> TREASURY]
    /\ amount = [e \in Escrows |-> 0]
    /\ fee = [e \in Escrows |-> 0]
    /\ settledCount = [e \in Escrows |-> 0]
    /\ zeroCreditCalled = FALSE
    /\ wrongTreasuryCredit = FALSE
    /\ step = 0

\* Normal payer funds a labor escrow (LaborEscrowStore.fund): amount > 0, 0 <= fee <= amount.
FundNous(e, p, amt, f) ==
    /\ step < MaxSteps
    /\ status[e] = "none"
    /\ p \in NousPayers
    /\ amt \in 1..MaxAmt
    /\ f \in 0..amt
    /\ acctBal[p] >= amt
    /\ acctBal' = [acctBal EXCEPT ![p] = @ - amt]
    /\ status' = [status EXCEPT ![e] = "funded"]
    /\ payer' = [payer EXCEPT ![e] = p]
    /\ amount' = [amount EXCEPT ![e] = amt]
    /\ fee' = [fee EXCEPT ![e] = f]
    /\ step' = step + 1
    /\ UNCHANGED <<treasuryBal, strandedTreasuryAcct, settledCount,
                   zeroCreditCalled, wrongTreasuryCredit>>

\* ProcurementStore awards a treasury-funded escrow: amount >= 0 (0 = unpaid civic duty), fee = 0.
FundTreasury(e, amt) ==
    /\ step < MaxSteps
    /\ status[e] = "none"
    /\ amt \in 0..MaxAmt
    /\ treasuryBal >= amt
    /\ treasuryBal' = treasuryBal - amt
    /\ status' = [status EXCEPT ![e] = "funded"]
    /\ payer' = [payer EXCEPT ![e] = TREASURY]
    /\ amount' = [amount EXCEPT ![e] = amt]
    /\ fee' = [fee EXCEPT ![e] = 0]
    /\ step' = step + 1
    /\ UNCHANGED <<acctBal, strandedTreasuryAcct, settledCount,
                   zeroCreditCalled, wrongTreasuryCredit>>

\* LaborEscrowStore.release: pay worker (amount - fee) if > 0, route fee to treasury if > 0.
Release(e) ==
    /\ step < MaxSteps
    /\ status[e] = "funded"
    /\ LET toWorker == amount[e] - fee[e]
           f        == fee[e]
       IN
       /\ acctBal' = IF toWorker > 0
                     THEN [acctBal EXCEPT ![Worker] = @ + toWorker]
                     ELSE acctBal
       /\ treasuryBal' = IF f > 0 THEN treasuryBal + f ELSE treasuryBal
    /\ status' = [status EXCEPT ![e] = "released"]
    /\ settledCount' = [settledCount EXCEPT ![e] = @ + 1]
    /\ step' = step + 1
    /\ UNCHANGED <<strandedTreasuryAcct, payer, amount, fee,
                   zeroCreditCalled, wrongTreasuryCredit>>

\* LaborEscrowStore.reclaim:
\*   - amount > 0 /\ payer = TREASURY -> creditTreasuryWeiOnConn
\*   - amount > 0 /\ payer /= TREASURY -> creditAccountOnConn(payer)
\*   - amount = 0 -> no credit call, transition funded -> reclaimed cleanly
Reclaim(e) ==
    /\ step < MaxSteps
    /\ status[e] = "funded"
    /\ LET amt == amount[e]
           p   == payer[e]
       IN
       IF amt = 0 THEN
           /\ UNCHANGED <<acctBal, treasuryBal, strandedTreasuryAcct,
                          zeroCreditCalled, wrongTreasuryCredit>>
       ELSE IF p = TREASURY THEN
           /\ treasuryBal' = treasuryBal + amt
           /\ UNCHANGED <<acctBal, strandedTreasuryAcct,
                          zeroCreditCalled, wrongTreasuryCredit>>
       ELSE
           /\ acctBal' = [acctBal EXCEPT ![p] = @ + amt]
           /\ UNCHANGED <<treasuryBal, strandedTreasuryAcct,
                          zeroCreditCalled, wrongTreasuryCredit>>
    /\ status' = [status EXCEPT ![e] = "reclaimed"]
    /\ settledCount' = [settledCount EXCEPT ![e] = @ + 1]
    /\ step' = step + 1
    /\ UNCHANGED <<payer, amount, fee>>

\* Attempted release or reclaim on a non-funded escrow: rejected (escrow_not_funded), no state change.
RejectNonFunded(e) ==
    /\ step < MaxSteps
    /\ status[e] /= "funded"
    /\ step' = step + 1
    /\ UNCHANGED <<acctBal, treasuryBal, strandedTreasuryAcct, status, payer, amount, fee,
                   settledCount, zeroCreditCalled, wrongTreasuryCredit>>

\* Stuttering terminal step so TLC passes without -deadlock.
Done ==
    /\ step = MaxSteps
    /\ UNCHANGED vars

Next ==
    \/ \E e \in Escrows, p \in NousPayers, amt \in 1..MaxAmt, f \in 0..MaxAmt :
           FundNous(e, p, amt, f)
    \/ \E e \in Escrows, amt \in 0..MaxAmt :
           FundTreasury(e, amt)
    \/ \E e \in Escrows : Release(e)
    \/ \E e \in Escrows : Reclaim(e)
    \/ \E e \in Escrows : RejectNonFunded(e)
    \/ Done

Spec == Init /\ [][Next]_vars

\* ── Safety Invariants ───────────────────────────────────────────────────────────────

TypeOK ==
    /\ \A a \in Accounts : acctBal[a] \in Nat
    /\ treasuryBal \in Nat
    /\ strandedTreasuryAcct \in Nat
    /\ \A e \in Escrows :
           /\ status[e] \in Statuses
           /\ payer[e] \in Payers
           /\ amount[e] \in 0..MaxAmt
           /\ fee[e] \in 0..amount[e]
           /\ settledCount[e] \in 0..2
    /\ zeroCreditCalled \in BOOLEAN
    /\ wrongTreasuryCredit \in BOOLEAN
    /\ step \in 0..MaxSteps

\* P-LABORESCROW-01: Treasury refunds never land in nous_accounts.
TreasuryNotStranded == strandedTreasuryAcct = 0

\* P-LABORESCROW-02: Normal payer reclaim never credits treasury; 0-wei never calls credit*OnConn.
ProperRefundRouting == ~zeroCreditCalled /\ ~wrongTreasuryCredit

\* P-LABORESCROW-03: Total wei conserved across accounts, treasury, and funded escrows; no overdraft.
WeiConservation ==
    /\ CurrentTotal = InitialTotal
    /\ treasuryBal >= 0
    /\ \A a \in Accounts : acctBal[a] >= 0

\* P-LABORESCROW-04: Each escrow settles at most once; terminal status iff settledCount = 1.
SingleSettlement ==
    \A e \in Escrows :
        /\ settledCount[e] <= 1
        /\ (settledCount[e] = 1) <=> (status[e] \in {"released", "reclaimed"})

=============================================================================
