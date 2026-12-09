------------------------------ MODULE Disburse ------------------------------
(* A Government disbursement from the civic treasury, and curator pay, credit a named
   recipient in the same transaction: no wei is destroyed (D-MONEY-01; 2026-12-08).
   grid/src/irs/irs-store.ts disburse, disburseBatch, isPayeeInForce,
   grid/src/api/routes/irs.ts POST /api/v1/irs/disburse,
   grid/src/api/routes/library.ts POST /api/v1/library/curators/pay,
   grid/src/economy/wei-ops.ts debitTreasuryWeiOnConn, creditAccountOnConn.
   A request names one payee (a disbursement) or a list of payees (curator pay). Every request
   is ONE transaction (disburseBatch): the treasury pays the sum once, then each payee is
   credited in order, and the whole request commits or rolls back (P-DISBURSE-06). It runs
   step by step as the code does it:
     Validate   the route checks the body and asks the registry about EVERY payee: one that is
                missing, malformed, not a citizen or not in force refuses the whole request
                here, before any audit event or database write (P-DISBURSE-02, -07)
     Lock       one irs.disbursement_authorized per payee, then SELECT ... FROM civic_treasury
                ... FOR UPDATE; refused (402, rollback) when the treasury holds less than the sum
     Debit      UPDATE civic_treasury SET balance_wei = balance_wei - sum
     Credit     creditAccountOnConn on the next payee (INSERT ... ON DUPLICATE KEY), once per payee
     Commit     commit, then one irs.disbursement_executed per payee
     Fail       any error after the lock -> rollback, undoing every write of this transaction
   Account 0 stands for a payee that is not in force (not in the registry, revoked or frozen): it
   must never receive wei. P-DISBURSE-01..07. *)
EXTENDS Integers, Sequences, FiniteSets

\* Bounds: NR requests over NA accounts, a treasury of C0. Request r is, by (r-1) mod 4,
\*   0: a disbursement to account ((r-1) mod NA)+1
\*   1: a disbursement whose recipient is not in force (refused at Validate)
\*   2: curator pay to accounts 1..NA in order
\*   3: curator pay to account 1 and to one curator not in force (refused at Validate)
\* for MaxAmt - ((r-1) mod MaxAmt) wei each.
CONSTANTS NR, NA, C0, MaxAmt

Reqs == 1..NR
Accts == 0..NA
Kind(r) == (r - 1) % 4
Payees(r) == CASE Kind(r) = 0 -> << ((r - 1) % NA) + 1 >>
             []   Kind(r) = 1 -> << 0 >>
             []   Kind(r) = 2 -> [i \in 1..NA |-> i]
             []   OTHER       -> << 1, 0 >>
Amount(r) == MaxAmt - ((r - 1) % MaxAmt)
N(r) == Len(Payees(r))
Sum(r) == Amount(r) * N(r)
Payee(r, i) == Payees(r)[i]
InForce(r) == \A i \in 1..N(r) : Payee(r, i) # 0

\* idx[r]: the next payee to credit (1..N(r)+1). paid[r]: payees committed (0 or N(r)).
VARIABLES treasury, acct, pc, idx, paid, lock, authEv, execEv
vars == <<treasury, acct, pc, idx, paid, lock, authEv, execEv>>

RECURSIVE SumF(_, _)
SumF(f, S) == IF S = {} THEN 0 ELSE LET x == CHOOSE y \in S : TRUE IN f[x] + SumF(f, S \ {x})

Total == C0
Open == {"debited", "credited"}
\* Wei taken from the treasury and not yet given to anyone (debited, not all payees credited).
InFlight == SumF([r \in Reqs |-> IF pc[r] \in Open THEN Amount(r) * (N(r) - (idx[r] - 1)) ELSE 0], Reqs)
\* Payees 1..k of request r that are account a.
Hits(r, k, a) == Cardinality({i \in 1..k : Payee(r, i) = a})
\* What account a should hold: every committed payment to it, plus the credits of an open transaction.
Expected(a) == SumF([r \in Reqs |-> Amount(r) * (Hits(r, paid[r], a)
                       + (IF pc[r] \in Open THEN Hits(r, idx[r] - 1, a) ELSE 0))], Reqs)

Init == /\ treasury = C0
        /\ acct = [a \in Accts |-> 0]
        /\ pc = [r \in Reqs |-> "idle"]
        /\ idx = [r \in Reqs |-> 1]
        /\ paid = [r \in Reqs |-> 0]
        /\ lock = 0
        /\ authEv = [r \in Reqs |-> 0]
        /\ execEv = [r \in Reqs |-> 0]

\* The route asks the registry about every payee before anything else happens.
Validate(r) == /\ pc[r] = "idle"
               /\ pc' = [pc EXCEPT ![r] = IF InForce(r) THEN "valid" ELSE "invalid"]
               /\ UNCHANGED <<treasury, acct, idx, paid, lock, authEv, execEv>>

\* One irs.disbursement_authorized per payee is emitted before the store is called, refused or not.
Lock(r) == /\ pc[r] = "valid" /\ lock = 0
           /\ authEv' = [authEv EXCEPT ![r] = N(r)]
           /\ IF treasury < Sum(r)
                 THEN /\ pc' = [pc EXCEPT ![r] = "refused"] /\ UNCHANGED lock
                 ELSE /\ pc' = [pc EXCEPT ![r] = "locked"] /\ lock' = r
           /\ UNCHANGED <<treasury, acct, idx, paid, execEv>>

Debit(r) == /\ pc[r] = "locked"
            /\ treasury' = treasury - Sum(r)
            /\ pc' = [pc EXCEPT ![r] = "debited"]
            /\ UNCHANGED <<acct, idx, paid, lock, authEv, execEv>>

Credit(r) == /\ pc[r] = "debited"
             /\ acct' = [acct EXCEPT ![Payee(r, idx[r])] = @ + Amount(r)]
             /\ idx' = [idx EXCEPT ![r] = @ + 1]
             /\ pc' = [pc EXCEPT ![r] = IF idx[r] = N(r) THEN "credited" ELSE "debited"]
             /\ UNCHANGED <<treasury, paid, lock, authEv, execEv>>

Commit(r) == /\ pc[r] = "credited"
             /\ paid' = [paid EXCEPT ![r] = N(r)]
             /\ execEv' = [execEv EXCEPT ![r] = N(r)]
             /\ lock' = 0
             /\ pc' = [pc EXCEPT ![r] = "done"]
             /\ UNCHANGED <<treasury, acct, idx, authEv>>

\* Rollback: the treasury gets the sum back and every credit of this transaction is undone.
Fail(r) == /\ pc[r] \in {"locked"} \cup Open
           /\ treasury' = IF pc[r] = "locked" THEN treasury ELSE treasury + Sum(r)
           /\ acct' = IF pc[r] = "locked" THEN acct
                      ELSE [a \in Accts |-> acct[a] - Amount(r) * Hits(r, idx[r] - 1, a)]
           /\ pc' = [pc EXCEPT ![r] = "failed"]
           /\ idx' = [idx EXCEPT ![r] = 1]
           /\ lock' = 0
           /\ UNCHANGED <<paid, authEv, execEv>>

Next == \E r \in Reqs : Validate(r) \/ Lock(r) \/ Debit(r) \/ Credit(r) \/ Commit(r) \/ Fail(r)

Ended == \A r \in Reqs : pc[r] \in {"done", "refused", "invalid", "failed"}
Spec == Init /\ [][Next \/ (Ended /\ UNCHANGED vars)]_vars
        /\ \A r \in Reqs : WF_vars(Validate(r) \/ Lock(r) \/ Debit(r) \/ Credit(r) \/ Commit(r))

Pcs == {"idle", "valid", "invalid", "locked", "debited", "credited", "done", "refused", "failed"}
TypeOK == /\ treasury \in Int /\ acct \in [Accts -> Int]
          /\ pc \in [Reqs -> Pcs] /\ idx \in [Reqs -> Nat] /\ paid \in [Reqs -> Nat]
          /\ lock \in Reqs \cup {0} /\ authEv \in [Reqs -> Nat] /\ execEv \in [Reqs -> Nat]

\* P-DISBURSE-01: no wei is created or lost, at every step; with nothing in flight the treasury
\* plus every account holds exactly what it held at the start.
Conservation == treasury + SumF(acct, Accts) + InFlight = Total
SettledConservation == (\A r \in Reqs : pc[r] \notin Open) => treasury + SumF(acct, Accts) = Total

\* P-DISBURSE-02: a request refused for its body or a payee moves nothing and emits nothing; a
\* request refused for funds moves nothing; the treasury never goes below 0; a payee not in
\* force (account 0) is never paid.
InvalidMovesNothing == \A r \in Reqs : pc[r] = "invalid" => paid[r] = 0 /\ authEv[r] = 0 /\ execEv[r] = 0
NoOverdraft == treasury >= 0 /\ \A a \in Accts : acct[a] >= 0
NobodyPaid == acct[0] = 0

\* P-DISBURSE-03, P-DISBURSE-05: every account holds exactly what was committed to it (plus the credits of
\* an open transaction), so every wei that left the treasury arrived at the payee it was meant for.
ExactCredit == \A a \in Accts : acct[a] = Expected(a)

\* P-DISBURSE-04: a transaction that has locked or written holds the treasury lock.
WritesUnderLock == \A r \in Reqs : pc[r] \in {"locked"} \cup Open => lock = r

\* P-DISBURSE-06: a request pays every payee or none: done means all, refused or failed means none.
AllOrNothing == \A r \in Reqs : /\ paid[r] \in {0, N(r)}
                                /\ pc[r] = "done" <=> paid[r] = N(r)
                                /\ pc[r] \in {"refused", "failed", "invalid"} => paid[r] = 0
AuditMatches == \A r \in Reqs : execEv[r] = paid[r] /\ authEv[r] \in {0, N(r)} /\ (execEv[r] > 0 => authEv[r] = N(r))

\* P-DISBURSE-07: a request with any payee not in force never gets past Validate.
RegistryChecked == \A r \in Reqs : ~InForce(r) => pc[r] \in {"idle", "invalid"}

AllEnd == <>Ended
=============================================================================
