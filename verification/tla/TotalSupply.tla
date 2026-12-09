---------------------------- MODULE TotalSupply ----------------------------
(* The whole-Grid total supply (D-MONEY-01, 2026-12-08). Every money flow of the Grid runs here
   against one ledger of every wei holder:
     civic treasury       civic_treasury.balance_wei              holder T
     Nous accounts        nous_accounts.balance_wei               holders A1..A(NA)
     Type B treasuries    type_b_treasury.bios_balance (wei)      holders B1..B(NB)
     marketplace escrow   marketplace_escrow.amount_wei, held or frozen   holder M1
     labor escrow         labor_escrow.amount_wei, funded         holders L1 (Nous payer), L2 (treasury payer)
   Wei enters the Grid only two ways: the founding grant (ProcurementStore.foundBase) and an
   operator endowment (EndowmentStore.endow). `issued` counts both.

   One transaction runs at a time (row locks serialise the transactions that touch the same
   rows, and transactions on different rows commute; the per-flow specs Disburse, Donation,
   Endowment, Stipend, DebtWork model the interleavings). A transaction runs as the code does it:
     Begin   the flow's checks under its locks; its writes are the list `ops`, in code order;
             a check that refuses inside the transaction (a cap, a missing row, a repeat)
             marks it `doomed`, so it can only roll back
     Step    one write: add `d` wei to holder `h`. A debit the holder cannot cover throws
             (insufficient_balance), so the step is not enabled and the transaction can only fail
     Commit  every write done: the transaction commits and the wei it issued is counted
     Fail    any error at any point (a refusal, a database fault, a throw): rollback restores
             every variable the transaction wrote
   An escrow is a holder: it holds its amount while held/frozen (marketplace) or funded (labor),
   and the status change that ends it is the write that takes the amount out of it.

   `Leaks` adds the paths that break conservation today (none has a caller in grid/src):
   TypeBTreasuryStore.applyTypeBEarning credits a Type B with no debit, and the one-sided
   primitives NousAccountStore.credit / TreasuryWeiStore.debitWei. With Leaks = TRUE, TLC must
   report Conservation violated. P-SUPPLY-01..03. *)
EXTENDS Integers, Sequences, FiniteSets

\* Bounds: NA accounts, NB Type B treasuries, amounts 1..MaxAmt, an endowment of at most Cap
\* per call and AcctCap per account, a founding grant of Grant.
CONSTANTS NA, NB, MaxAmt, Cap, AcctCap, Grant, Leaks

Accts == 1..NA
TBs == 1..NB
Amts == 1..MaxAmt
A(i) == <<"A", i>>
B(i) == <<"B", i>>
T == <<"T", 0>>
M == <<"M", 1>>
L1 == <<"L", 1>>
L2 == <<"L", 2>>
Holders == {T, M, L1, L2} \cup {A(i) : i \in Accts} \cup {B(i) : i \in TBs}
Buyer == A(1)
Seller == A(NA)
Worker == A(NA)
Creditor == A(1)

VARIABLES bal, issued, endowed, founded, tbRow, mst, mamt, lst, lamt, lfee, txn, snap
vars == <<bal, issued, endowed, founded, tbRow, mst, mamt, lst, lamt, lfee, txn, snap>>
state == <<bal, issued, endowed, founded, tbRow, mst, mamt, lst, lamt, lfee>>

RECURSIVE SumF(_, _)
SumF(f, S) == IF S = {} THEN 0 ELSE LET x == CHOOSE y \in S : TRUE IN f[x] + SumF(f, S \ {x})
Held == SumF(bal, Holders)

Op(h, d) == [h |-> h, d |-> d]
\* A write of 0 that the code skips (an `if (x > 0n)` guard) is simply absent.
Opt(h, d) == IF d = 0 THEN << >> ELSE << Op(h, d) >>

NoTxn == [open |-> FALSE, ops |-> << >>, i |-> 1, issue |-> 0, doomed |-> FALSE, name |-> "none"]

Init == /\ bal = [h \in Holders |-> 0]
        /\ issued = 0
        /\ endowed = [i \in Accts |-> 0]
        /\ founded = FALSE
        /\ tbRow = [i \in TBs |-> FALSE]
        /\ mst = "none" /\ mamt = 0
        /\ lst = [k \in 1..2 |-> "none"] /\ lamt = [k \in 1..2 |-> 0] /\ lfee = 0
        /\ txn = NoTxn
        /\ snap = <<>>

\* Begin a transaction: save every variable it may write, apply its row/status changes, queue
\* its money writes. The status changes are rolled back with the money on Fail.
BeginTxn(name, ops, issue, doomed) ==
    /\ ~txn.open
    /\ snap' = state
    /\ txn' = [open |-> TRUE, ops |-> ops, i |-> 1, issue |-> issue, doomed |-> doomed, name |-> name]

Keep == UNCHANGED <<bal, issued>>

\* ── Sources ───────────────────────────────────────────────────────────────────────────
\* EndowmentStore.endow: cap checked before the transaction (x > Cap is refused with no write);
\* the lifetime cap is checked under the SUM ... FOR UPDATE lock and rolls back.
EndowmentStore_endow(a, x) ==
    /\ x <= Cap
    /\ LET over == endowed[a] + x > AcctCap IN
       /\ BeginTxn("endow", IF over THEN << >> ELSE << Op(A(a), x) >>, IF over THEN 0 ELSE x, over)
       /\ endowed' = IF over THEN endowed ELSE [endowed EXCEPT ![a] = @ + x]
    /\ UNCHANGED <<bal, issued, founded, tbRow, mst, mamt, lst, lamt, lfee>>

\* ProcurementStore.foundBase: once per Grid (a notice already carries the law ref: rollback).
ProcurementStore_foundBase ==
    /\ BeginTxn("foundBase", IF founded THEN << >> ELSE << Op(T, Grant) >>, IF founded THEN 0 ELSE Grant, founded)
    /\ founded' = TRUE
    /\ UNCHANGED <<bal, issued, endowed, tbRow, mst, mamt, lst, lamt, lfee>>

\* ── Moves between accounts and the treasury ──────────────────────────────────────────────
\* NousAccountStore.transfer (trades); ParcelStore.payIou and settleCowork make the same writes.
NousAccountStore_transfer(a, b, x) ==
    /\ a # b
    /\ BeginTxn("transfer", << Op(A(a), -x), Op(A(b), x) >>, 0, FALSE)
    /\ UNCHANGED <<bal, issued, endowed, founded, tbRow, mst, mamt, lst, lamt, lfee>>

\* NousAccountStore.chargeToTreasury: parcel purchase, upkeep, community / business / blueprint
\* fees, sponsorship bond, structure-revenue skim, operator slash; CivicDueStore.payWithWei
\* makes the same writes.
NousAccountStore_chargeToTreasury(a, x) ==
    /\ BeginTxn("charge", << Op(A(a), -x), Op(T, x) >>, 0, FALSE)
    /\ UNCHANGED <<bal, issued, endowed, founded, tbRow, mst, mamt, lst, lamt, lfee>>

\* IrsStore.disburse (a disbursement, and each curator's pay); NousAccountStore.refundFromTreasury
\* (sponsorship bond refund) makes the same writes.
IrsStore_disburse(a, x) ==
    /\ BeginTxn("disburse", << Op(T, -x), Op(A(a), x) >>, 0, FALSE)
    /\ UNCHANGED <<bal, issued, endowed, founded, tbRow, mst, mamt, lst, lamt, lfee>>

\* ── Marketplace ───────────────────────────────────────────────────────────────────────────
MarketplaceStore_acceptBid(x) ==
    /\ mst = "none"
    /\ BeginTxn("acceptBid", << Op(Buyer, -x), Op(M, x) >>, 0, FALSE)
    /\ mst' = "held" /\ mamt' = x
    /\ UNCHANGED <<bal, issued, endowed, founded, tbRow, lst, lamt, lfee>>

\* A dispute, or the settlement timeout's auto-dispute, only freezes the escrow.
MarketplaceStore_dispute ==
    /\ mst = "held"
    /\ BeginTxn("dispute", << >>, 0, FALSE)
    /\ mst' = "frozen"
    /\ UNCHANGED <<bal, issued, endowed, founded, tbRow, mamt, lst, lamt, lfee>>

\* settle: fee = FLOOR(amount * rate). The seller's credit throws when the payout is 0.
MarketplaceStore_settle(fee) ==
    /\ mst = "held" /\ fee <= mamt
    /\ BeginTxn("settle", << Op(Seller, mamt - fee), Op(T, fee), Op(M, -mamt) >>, 0, mamt - fee = 0)
    /\ mst' = "settled"
    /\ UNCHANGED <<bal, issued, endowed, founded, tbRow, mamt, lst, lamt, lfee>>

\* ── Labor escrow between Nous (LaborEscrowStore) ───────────────────────────────────────────
LaborEscrowStore_fund(x, fee) ==
    /\ lst[1] = "none" /\ fee <= x
    /\ BeginTxn("fund", << Op(Buyer, -x), Op(L1, x) >>, 0, FALSE)
    /\ lst' = [lst EXCEPT ![1] = "funded"] /\ lamt' = [lamt EXCEPT ![1] = x] /\ lfee' = fee
    /\ UNCHANGED <<bal, issued, endowed, founded, tbRow, mst, mamt>>

LaborEscrowStore_release ==
    /\ lst[1] = "funded"
    /\ BeginTxn("release", Opt(Worker, lamt[1] - lfee) \o Opt(T, lfee) \o << Op(L1, -lamt[1]) >>, 0, FALSE)
    /\ lst' = [lst EXCEPT ![1] = "released"]
    /\ UNCHANGED <<bal, issued, endowed, founded, tbRow, mst, mamt, lamt, lfee>>

LaborEscrowStore_reclaim ==
    /\ lst[1] = "funded"
    /\ BeginTxn("reclaim", << Op(Buyer, lamt[1]), Op(L1, -lamt[1]) >>, 0, FALSE)
    /\ lst' = [lst EXCEPT ![1] = "reclaimed"]
    /\ UNCHANGED <<bal, issued, endowed, founded, tbRow, mst, mamt, lamt, lfee>>

\* ── Build jobs paid by the treasury (ProcurementStore) ───────────────────────────────────────
\* takeAtBudget and award: the treasury funds the job's escrow (a bid of 0 moves nothing).
ProcurementStore_takeAtBudget(x) ==
    /\ lst[2] = "none"
    /\ BeginTxn("take", Opt(T, -x) \o << Op(L2, x) >>, 0, FALSE)
    /\ lst' = [lst EXCEPT ![2] = "funded"] /\ lamt' = [lamt EXCEPT ![2] = x]
    /\ UNCHANGED <<bal, issued, endowed, founded, tbRow, mst, mamt, lfee>>

\* settleContract (a bidding notice): the whole award to the worker.
ProcurementStore_settleContract ==
    /\ lst[2] = "funded"
    /\ BeginTxn("settleContract", Opt(Worker, lamt[2]) \o << Op(L2, -lamt[2]) >>, 0, FALSE)
    /\ lst' = [lst EXCEPT ![2] = "released"]
    /\ UNCHANGED <<bal, issued, endowed, founded, tbRow, mst, mamt, lamt, lfee>>

\* inspect (pass or fail): the working-time pay `pay` <= the award; the worker's debts first
\* (`debt` of it to the creditor), the rest to the worker, the unearned award back to the treasury.
ProcurementStore_inspect(pay, debt) ==
    /\ lst[2] = "funded" /\ pay <= lamt[2] /\ debt <= pay
    /\ BeginTxn("inspect", Opt(Creditor, debt) \o Opt(Worker, pay - debt) \o Opt(T, lamt[2] - pay)
                             \o << Op(L2, -lamt[2]) >>, 0, FALSE)
    /\ lst' = [lst EXCEPT ![2] = "released"]
    /\ UNCHANGED <<bal, issued, endowed, founded, tbRow, mst, mamt, lamt, lfee>>

\* ── Type B treasuries (TypeBTreasuryStore) ───────────────────────────────────────────────────
TypeBTreasuryStore_endow(t, x) ==
    /\ BeginTxn("tbEndow", << Op(T, -x), Op(B(t), x) >>, 0, FALSE)
    /\ tbRow' = [tbRow EXCEPT ![t] = TRUE]
    /\ UNCHANGED <<bal, issued, endowed, founded, mst, mamt, lst, lamt, lfee>>

\* donate and payStipend return null (no write) when the Type B has no treasury row.
TypeBTreasuryStore_donate(t, a, x) ==
    /\ tbRow[t]
    /\ BeginTxn("donate", << Op(A(a), -x), Op(B(t), x) >>, 0, FALSE)
    /\ UNCHANGED <<bal, issued, endowed, founded, tbRow, mst, mamt, lst, lamt, lfee>>

\* The stipend takes min(stipend, balance) — the UPDATE always runs, the credit only when > 0.
TypeBTreasuryStore_payStipend(t, s) ==
    /\ tbRow[t]
    /\ LET moved == IF s < bal[B(t)] THEN s ELSE bal[B(t)] IN
       BeginTxn("stipend", << Op(B(t), -moved) >> \o Opt(T, moved), 0, FALSE)
    /\ UNCHANGED <<bal, issued, endowed, founded, tbRow, mst, mamt, lst, lamt, lfee>>

\* ── Known leaks (excluded; no caller in grid/src) ─────────────────────────────────────────────
TypeBTreasuryStore_applyTypeBEarning(t, g) ==
    /\ Leaks /\ tbRow[t]
    /\ BeginTxn("earning", << Op(B(t), g) >>, 0, FALSE)
    /\ UNCHANGED <<bal, issued, endowed, founded, tbRow, mst, mamt, lst, lamt, lfee>>
NousAccountStore_credit(a, x) ==
    /\ Leaks
    /\ BeginTxn("credit", << Op(A(a), x) >>, 0, FALSE)
    /\ UNCHANGED <<bal, issued, endowed, founded, tbRow, mst, mamt, lst, lamt, lfee>>
TreasuryWeiStore_debitWei(x) ==
    /\ Leaks
    /\ BeginTxn("debitWei", << Op(T, -x) >>, 0, FALSE)
    /\ UNCHANGED <<bal, issued, endowed, founded, tbRow, mst, mamt, lst, lamt, lfee>>

\* ── The transaction's writes ──────────────────────────────────────────────────────────────────
Step == /\ txn.open /\ ~txn.doomed /\ txn.i <= Len(txn.ops)
        /\ LET o == txn.ops[txn.i] IN
           /\ bal[o.h] + o.d >= 0     \* a debit the holder cannot cover throws instead
           /\ bal' = [bal EXCEPT ![o.h] = @ + o.d]
        /\ txn' = [txn EXCEPT !.i = @ + 1]
        /\ UNCHANGED <<issued, endowed, founded, tbRow, mst, mamt, lst, lamt, lfee, snap>>

Commit == /\ txn.open /\ ~txn.doomed /\ txn.i > Len(txn.ops)
          /\ issued' = issued + txn.issue
          /\ txn' = NoTxn /\ snap' = <<>>
          /\ UNCHANGED <<bal, endowed, founded, tbRow, mst, mamt, lst, lamt, lfee>>

Fail == /\ txn.open
        /\ bal' = snap[1] /\ issued' = snap[2] /\ endowed' = snap[3] /\ founded' = snap[4]
        /\ tbRow' = snap[5] /\ mst' = snap[6] /\ mamt' = snap[7] /\ lst' = snap[8]
        /\ lamt' = snap[9] /\ lfee' = snap[10]
        /\ txn' = NoTxn /\ snap' = <<>>

Next == \/ Step \/ Commit \/ Fail
        \/ \E a \in Accts, x \in 1..(Cap + 1) : EndowmentStore_endow(a, x)
        \/ ProcurementStore_foundBase
        \/ \E a, b \in Accts, x \in Amts : NousAccountStore_transfer(a, b, x)
        \/ \E a \in Accts, x \in Amts : NousAccountStore_chargeToTreasury(a, x) \/ IrsStore_disburse(a, x)
        \/ \E x \in Amts : MarketplaceStore_acceptBid(x) \/ ProcurementStore_takeAtBudget(x - 1)
        \/ MarketplaceStore_dispute
        \/ \E fee \in 0..MaxAmt : MarketplaceStore_settle(fee)
        \/ \E x \in Amts, fee \in 0..MaxAmt : LaborEscrowStore_fund(x, fee)
        \/ LaborEscrowStore_release \/ LaborEscrowStore_reclaim \/ ProcurementStore_settleContract
        \/ \E pay, debt \in 0..MaxAmt : ProcurementStore_inspect(pay, debt)
        \/ \E t \in TBs, x \in Amts : TypeBTreasuryStore_endow(t, x) \/ TypeBTreasuryStore_payStipend(t, x)
        \/ \E t \in TBs, a \in Accts, x \in Amts : TypeBTreasuryStore_donate(t, a, x)
        \/ \E t \in TBs, x \in Amts : TypeBTreasuryStore_applyTypeBEarning(t, x)
        \/ \E a \in Accts, x \in Amts : NousAccountStore_credit(a, x)
        \/ \E x \in Amts : TreasuryWeiStore_debitWei(x)

Spec == Init /\ [][Next]_vars

TypeOK == /\ bal \in [Holders -> Int] /\ issued \in Nat /\ endowed \in [Accts -> Nat]
          /\ founded \in BOOLEAN /\ tbRow \in [TBs -> BOOLEAN]
          /\ mst \in {"none", "held", "frozen", "settled"} /\ mamt \in Nat
          /\ lst \in [1..2 -> {"none", "funded", "released", "reclaimed"}] /\ lamt \in [1..2 -> Nat]
          /\ lfee \in Nat /\ txn.open \in BOOLEAN

\* P-SUPPLY-01: with no transaction open, the wei held everywhere equals the wei ever issued;
\* while one is open, the committed state (the snapshot it rolls back to) still does.
Conservation == ~txn.open => Held = issued
CommittedConservation == txn.open => SumF(snap[1], Holders) = snap[2]

\* P-SUPPLY-02: a committed transaction changes the total by exactly what it issued: only the
\* founding grant and an endowment issue; with the whole transaction applied, the ledger moved by
\* exactly txn.issue.
IssueExact == (txn.open /\ txn.i > Len(txn.ops) /\ ~txn.doomed) => Held = snap[2] + txn.issue
OnlySourcesIssue == txn.open /\ txn.issue > 0 => txn.name \in {"endow", "foundBase"}
NoOverdraft == \A h \in Holders : bal[h] >= 0
EndowCaps == \A a \in Accts : endowed[a] <= AcctCap

\* P-SUPPLY-03: an escrow holds exactly its amount while held or frozen (marketplace) or funded
\* (labor), and nothing otherwise; a dispute freezes it and moves nothing.
EscrowMatchesStatus ==
    ~txn.open => /\ bal[M] = (IF mst \in {"held", "frozen"} THEN mamt ELSE 0)
                 /\ \A k \in 1..2 : bal[<<"L", k>>] = (IF lst[k] = "funded" THEN lamt[k] ELSE 0)
=============================================================================
