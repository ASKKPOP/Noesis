------------------------------ MODULE DebtWork ------------------------------
(* Debts are paid by paid Grid work (operator 2026-12-01).
   grid/src/civic/parcel-registry.ts revokeRole, grid/src/economy/procurement-store.ts
   takeAtBudget / markBuilt / inspect, grid/src/economy/wage-split.ts splitWage.
   A Nous takes a civic build job (the treasury pays the budget into escrow), says it is built,
   and the crew passes or fails it. A taken job must be finished: it never goes back. Working time is paid even on a fail, and a fail
   fires the taker from that job (operator 2026-12-01). A pass pays the taker's debts oldest first, the last in part,
   the rest to the taker. Meanwhile debts are recorded, paid with money, and roles revoked.
   P-DEBTWORK-01..05; P-DEBTWORK-06's boundary: only a crew verdict moves a built job. *)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS a, b, Contracts, Budget, Treasury0, Balance0, MaxOwed, Important, admin, other
\* People who might ask the Portal to sign: only `admin` is a tier-5 Portal administrator.
Admins == {admin}
People == {admin, other}
\* D-MONEY-12: an important job (a subset of Contracts) is judged by the Portal administrator, a
\* routine one by the crew.
Need(c) == IF c \in Important THEN "portal" ELSE "crew"

Nous == {a, b}
\* Three debts, oldest first: two that a owes b, one that b owes a.
Order == <<"i1", "i2", "i3">>
Debtor == [i \in {"i1", "i2", "i3"} |-> IF i = "i3" THEN b ELSE a]
Creditor == [i \in {"i1", "i2", "i3"} |-> IF i = "i3" THEN a ELSE b]

Ious == {Order[k] : k \in 1..Len(Order)}
Live == {"active", "built"}

VARIABLES treasury, bal, owed, cst, taker, escrow, paid, role, founded, work, fired, judgedBy, portalDeciders
vars == <<treasury, bal, owed, cst, taker, escrow, paid, role, founded, work, fired, judgedBy, portalDeciders>>

RECURSIVE SumF(_, _)
SumF(f, S) == IF S = {} THEN 0 ELSE LET x == CHOOSE y \in S : TRUE IN f[x] + SumF(f, S \ {x})

\* The founding grant (D-MONEY-11): exactly the wage of every base job, made once.
Grant == Budget * Cardinality(Contracts)
Total == Treasury0 + Balance0 * Cardinality(Nous) + (IF founded THEN Grant ELSE 0)

Init == /\ treasury = Treasury0
        /\ bal = [n \in Nous |-> Balance0]
        /\ owed = [i \in Ious |-> 0]
        /\ cst = [c \in Contracts |-> "unposted"]
        /\ taker = [c \in Contracts |-> "none"]
        /\ escrow = [c \in Contracts |-> 0]
        /\ paid = [c \in Contracts |-> 0]
        /\ role = TRUE
        /\ founded = FALSE
        /\ work = [c \in Contracts |-> 0]
        /\ fired = [c \in Contracts |-> {}]
        /\ judgedBy = [c \in Contracts |-> {}]
        /\ portalDeciders = {}

\* A debt is recorded (co-work not paid): bookkeeping only, no money moves.
Lend(i) == /\ owed[i] < MaxOwed
           /\ owed' = [owed EXCEPT ![i] = @ + 1]
           /\ UNCHANGED <<treasury, bal, cst, taker, escrow, paid, role, founded, work, fired, judgedBy, portalDeciders>>

\* The debtor pays one debt in full with its own money (/civic/ious/:id/pay).
PayDebt(i) == /\ owed[i] > 0 /\ bal[Debtor[i]] >= owed[i]
              /\ bal' = [bal EXCEPT ![Debtor[i]] = @ - owed[i], ![Creditor[i]] = @ + owed[i]]
              /\ owed' = [owed EXCEPT ![i] = 0]
              /\ UNCHANGED <<treasury, cst, taker, escrow, paid, role, founded, work, fired, judgedBy, portalDeciders>>

\* The owner revokes the role: severance, never touching a debt.
Revoke == /\ role
          /\ role' = FALSE
          /\ UNCHANGED <<treasury, bal, owed, cst, taker, escrow, paid, founded, work, fired, judgedBy, portalDeciders>>

\* A Nous fired once is barred from every job (operator 2026-12-01).
FiredAnywhere == UNION {fired[d] : d \in Contracts}
Take(c, n) == /\ cst[c] = "open" /\ treasury >= Budget /\ n \notin FiredAnywhere
              /\ \A d \in Contracts : ~(taker[d] = n /\ cst[d] \in Live)
              /\ treasury' = treasury - Budget
              /\ escrow' = [escrow EXCEPT ![c] = Budget]
              /\ cst' = [cst EXCEPT ![c] = "active"]
              /\ taker' = [taker EXCEPT ![c] = n]
              /\ UNCHANGED <<bal, owed, paid, role, founded, work, fired, judgedBy, portalDeciders>>

\* Says built after working time worth w wei (0 .. the cap): what that time earns.
Built(c, n, w) == /\ cst[c] = "active" /\ taker[c] = n
                  /\ cst' = [cst EXCEPT ![c] = "built"]
                  /\ work' = [work EXCEPT ![c] = w]
                  /\ UNCHANGED <<treasury, bal, owed, taker, escrow, paid, role, founded, fired, judgedBy, portalDeciders>>

(* (the old fail-back-to-active is gone: a fail fires — see Inspect) *)

\* P-DEBTWORK-08 (owner 2026-12-09, "pay per hall"): a pass pays the job's whole escrow (its wage),
\* a fail only the working time.
JobPay(c, pass) == IF pass THEN escrow[c] ELSE work[c]

\* splitWage: walk the debts oldest first, paying each while the wage lasts.
RECURSIVE Split(_, _, _, _)
Split(n, k, left, o) ==
    IF k > Len(Order) THEN [owed |-> o, left |-> left]
    ELSE LET i == Order[k]
             pay == IF Debtor[i] = n THEN (IF o[i] < left THEN o[i] ELSE left) ELSE 0
         IN Split(n, k + 1, left - pay, [o EXCEPT ![i] = @ - pay])

\* The crew's verdict. A pass pays the whole wage (owner 2026-12-09, "pay per hall"), a fail the
\* working time; from the escrow, debts first; the rest of the escrow goes back to the treasury. Pass settles the job; fail fires the taker from it and
\* opens it again.
Inspect(c, pass, signer, who) ==
    /\ cst[c] = "built"
    /\ signer = Need(c)   \* the wrong inspector moves nothing
    \* P-DEBTWORK-11: the Portal signs only for a tier-5 Portal administrator.
    /\ signer = "portal" => who \in Admins
    /\ portalDeciders' = IF signer = "portal" THEN portalDeciders \cup {who} ELSE portalDeciders
    /\ judgedBy' = [judgedBy EXCEPT ![c] = @ \cup {signer}]
    /\ LET n == taker[c]
           r == Split(n, 1, JobPay(c, pass), owed)
           got(m) == SumF([i \in Ious |-> IF Creditor[i] = m /\ Debtor[i] = n THEN owed[i] - r.owed[i] ELSE 0], Ious)
       IN /\ owed' = r.owed
          /\ bal' = [m \in Nous |-> bal[m] + got(m) + (IF m = n THEN r.left ELSE 0)]
          /\ fired' = IF pass THEN fired ELSE [fired EXCEPT ![c] = @ \cup {n}]
          /\ taker' = IF pass THEN taker ELSE [taker EXCEPT ![c] = "none"]
    /\ treasury' = treasury + (escrow[c] - JobPay(c, pass))
    /\ escrow' = [escrow EXCEPT ![c] = 0]
    /\ cst' = [cst EXCEPT ![c] = IF pass THEN "settled" ELSE "open"]
    /\ paid' = [paid EXCEPT ![c] = @ + 1]
    /\ work' = [work EXCEPT ![c] = 0]
    /\ UNCHANGED <<role, founded>>

\* The founding law (once): the treasury gets the grant and every base job is posted.
Found == /\ ~founded
         /\ founded' = TRUE
         /\ treasury' = treasury + Grant
         /\ cst' = [c \in Contracts |-> "open"]
         /\ UNCHANGED <<bal, owed, taker, escrow, paid, role, work, fired, judgedBy, portalDeciders>>

\* Rest.
Done == UNCHANGED vars   \* the world may rest at any time (only safety is claimed)

Next == \/ Done
        \/ Found
        \/ \E i \in Ious : Lend(i) \/ PayDebt(i)
        \/ Revoke
        \/ \E c \in Contracts : (\E pass \in BOOLEAN, signer \in {"crew", "portal"}, who \in People : Inspect(c, pass, signer, who))
                                 \/ \E n \in Nous : Take(c, n) \/ \E w \in 0..Budget : Built(c, n, w)

Spec == Init /\ [][Next]_vars

\* P-DEBTWORK-02: no wei created or lost.
Conservation == treasury + SumF(bal, Nous) + SumF(escrow, Contracts) = Total
\* P-DEBTWORK-04
\* Each attempt is paid once: one payment per Nous fired from the job, plus one if it passed.
PaidOnce == \A c \in Contracts : paid[c] = Cardinality(fired[c]) + (IF cst[c] = "settled" THEN 1 ELSE 0)
NeverRetakeAfterFired == \A c \in Contracts : cst[c] \in Live => taker[c] \notin FiredAnywhere
PayWithinCap == \A c \in Contracts : work[c] <= escrow[c]
OneLiveJob == \A n \in Nous : Cardinality({c \in Contracts : taker[c] = n /\ cst[c] \in Live}) <= 1
\* P-DEBTWORK-07: once founded, the grant is the jobs' total and jobs exist only after founding.
FoundedOnce == (~founded => \A c \in Contracts : cst[c] = "unposted") /\ treasury <= Treasury0 + Grant
EscrowHeld == \A c \in Contracts : escrow[c] = (IF cst[c] \in Live THEN Budget ELSE 0)

\* P-DEBTWORK-01: a revoke never changes a debt.
RevokeKeepsDebts == [][role' # role => owed' = owed]_vars
\* P-DEBTWORK-04: pay only out of `built`.
PaidOnlyFromBuilt == [][\A c \in Contracts : paid'[c] > paid[c] => cst[c] = "built"]_vars
\* P-DEBTWORK-04: a taken job must be finished — it stays live until the crew passes it.
MustFinish == [][\A c \in Contracts : cst[c] = "active" => cst'[c] \in {"active", "built"}]_vars
\* P-DEBTWORK-08: a pass sends the whole wage to the worker's side (nothing back to the treasury);
\* a fail exactly the working time's pay, the rest back.
WorkIsPaid == [][\A c \in Contracts : paid'[c] > paid[c] =>
                    treasury' = treasury + escrow[c] - (IF cst'[c] = "settled" THEN escrow[c] ELSE work[c])]_vars
PassPaysWage == [][\A c \in Contracts : (paid'[c] > paid[c] /\ cst'[c] = "settled") => treasury' = treasury]_vars
\* P-DEBTWORK-10: every verdict on a job came from its required inspector.
\* P-DEBTWORK-11: every Portal verdict was asked for by a Portal administrator.
OnlyAdminsDecide == portalDeciders \subseteq Admins
RightInspector == \A c \in Contracts : judgedBy[c] \subseteq {Need(c)}
\* P-DEBTWORK-05: no payment makes a debt grow (only Lend adds to a debt, and Lend pays nothing).
PayNeverGrows == [][(\E c \in Contracts : paid'[c] > paid[c]) => \A i \in Ious : owed'[i] <= owed[i]]_vars
\* P-DEBTWORK-03: on a pass the taker gains money only when none of its debts is left.
DebtsFirst == [][\A c \in Contracts :
                    (paid'[c] > paid[c] /\ bal'[taker[c]] > bal[taker[c]])
                        => \A i \in Ious : Debtor[i] = taker[c] => owed'[i] = 0]_vars
=============================================================================
