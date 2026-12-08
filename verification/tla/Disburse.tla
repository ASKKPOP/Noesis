------------------------------ MODULE Disburse ------------------------------
(* A Government disbursement from the civic treasury, and curator pay, credit a named
   recipient in the same transaction: no wei is destroyed (D-MONEY-01; 2026-12-08).
   grid/src/irs/irs-store.ts disburse, grid/src/api/routes/irs.ts POST /api/v1/irs/disburse,
   grid/src/api/routes/library.ts POST /api/v1/library/curators/pay,
   grid/src/economy/wei-ops.ts debitTreasuryWeiOnConn, creditAccountOnConn.
   A request names one payee (a disbursement) or a list of payees (curator pay: one
   transaction per curator, in order, stopping at the first refusal or failure). Each
   transaction runs step by step as the code does it:
     Validate   the route checks the body: a missing, malformed or non-citizen recipient is
                refused here, before any audit event or database write
     Lock       irs.disbursement_authorized, then SELECT ... FROM civic_treasury ... FOR UPDATE;
                refused (402, rollback) when the treasury holds less than the amount
     Debit      UPDATE civic_treasury SET balance_wei = balance_wei - amount
     Credit     creditAccountOnConn (INSERT ... ON DUPLICATE KEY on the payee's account)
     Commit     commit, then irs.disbursement_executed
     Fail       any error after the lock -> rollback, undoing what this transaction wrote
   Account 0 stands for "nobody": a request whose recipient is not valid names it, and it must
   never receive wei. P-DISBURSE-01..05. *)
EXTENDS Integers, Sequences, FiniteSets

\* Bounds: NR requests over NA accounts, a treasury of C0. Request r is, by (r-1) mod 3,
\*   0: a disbursement to account ((r-1) mod NA)+1
\*   1: a disbursement whose recipient is not valid (refused at Validate)
\*   2: curator pay to accounts 1..NA in order
\* for MaxAmt - ((r-1) mod MaxAmt) wei each.
CONSTANTS NR, NA, C0, MaxAmt

Reqs == 1..NR
Accts == 0..NA
Kind(r) == (r - 1) % 3
Payees(r) == CASE Kind(r) = 0 -> << ((r - 1) % NA) + 1 >>
             []   Kind(r) = 1 -> << 0 >>
             []   OTHER       -> [i \in 1..NA |-> i]
Amount(r) == MaxAmt - ((r - 1) % MaxAmt)
Payee(r, i) == Payees(r)[i]

VARIABLES treasury, acct, pc, idx, paid, lock, authEv, execEv
vars == <<treasury, acct, pc, idx, paid, lock, authEv, execEv>>

RECURSIVE SumF(_, _)
SumF(f, S) == IF S = {} THEN 0 ELSE LET x == CHOOSE y \in S : TRUE IN f[x] + SumF(f, S \ {x})

Total == C0
\* Wei taken from the treasury and not yet given to anyone (between Debit and Credit).
InFlight == SumF([r \in Reqs |-> IF pc[r] = "debited" THEN Amount(r) ELSE 0], Reqs)
\* What account a should hold: every committed payment to it, plus a credit not yet committed.
PaidTo(r, a) == Cardinality({i \in 1..paid[r] : Payee(r, i) = a})
Expected(a) == SumF([r \in Reqs |-> Amount(r) * PaidTo(r, a)
                       + (IF pc[r] = "credited" /\ Payee(r, idx[r]) = a THEN Amount(r) ELSE 0)], Reqs)

Init == /\ treasury = C0
        /\ acct = [a \in Accts |-> 0]
        /\ pc = [r \in Reqs |-> "idle"]
        /\ idx = [r \in Reqs |-> 1]
        /\ paid = [r \in Reqs |-> 0]
        /\ lock = 0
        /\ authEv = [r \in Reqs |-> 0]
        /\ execEv = [r \in Reqs |-> 0]

\* The route refuses a recipient that is not a citizen in force before anything else happens.
Validate(r) == /\ pc[r] = "idle"
               /\ pc' = [pc EXCEPT ![r] = IF Payee(r, 1) = 0 THEN "invalid" ELSE "valid"]
               /\ UNCHANGED <<treasury, acct, idx, paid, lock, authEv, execEv>>

\* irs.disbursement_authorized is emitted before the store is called, refused or not.
Lock(r) == /\ pc[r] = "valid" /\ lock = 0
           /\ authEv' = [authEv EXCEPT ![r] = @ + 1]
           /\ IF treasury < Amount(r)
                 THEN /\ pc' = [pc EXCEPT ![r] = "refused"] /\ UNCHANGED lock
                 ELSE /\ pc' = [pc EXCEPT ![r] = "locked"] /\ lock' = r
           /\ UNCHANGED <<treasury, acct, idx, paid, execEv>>

Debit(r) == /\ pc[r] = "locked"
            /\ treasury' = treasury - Amount(r)
            /\ pc' = [pc EXCEPT ![r] = "debited"]
            /\ UNCHANGED <<acct, idx, paid, lock, authEv, execEv>>

Credit(r) == /\ pc[r] = "debited"
             /\ acct' = [acct EXCEPT ![Payee(r, idx[r])] = @ + Amount(r)]
             /\ pc' = [pc EXCEPT ![r] = "credited"]
             /\ UNCHANGED <<treasury, idx, paid, lock, authEv, execEv>>

Commit(r) == /\ pc[r] = "credited"
             /\ paid' = [paid EXCEPT ![r] = @ + 1]
             /\ execEv' = [execEv EXCEPT ![r] = @ + 1]
             /\ lock' = 0
             /\ IF idx[r] < Len(Payees(r))
                   THEN /\ idx' = [idx EXCEPT ![r] = @ + 1] /\ pc' = [pc EXCEPT ![r] = "valid"]
                   ELSE /\ pc' = [pc EXCEPT ![r] = "done"] /\ UNCHANGED idx
             /\ UNCHANGED <<treasury, acct, authEv>>

Fail(r) == /\ pc[r] \in {"locked", "debited", "credited"}
           /\ treasury' = IF pc[r] = "locked" THEN treasury ELSE treasury + Amount(r)
           /\ acct' = IF pc[r] = "credited" THEN [acct EXCEPT ![Payee(r, idx[r])] = @ - Amount(r)] ELSE acct
           /\ pc' = [pc EXCEPT ![r] = "failed"]
           /\ lock' = 0
           /\ UNCHANGED <<idx, paid, authEv, execEv>>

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
SettledConservation == (\A r \in Reqs : pc[r] # "debited") => treasury + SumF(acct, Accts) = Total

\* P-DISBURSE-02: a request refused for its body moves nothing and emits nothing; a request
\* refused for funds moves nothing; the treasury never goes below 0; nobody (account 0) is
\* never paid.
InvalidMovesNothing == \A r \in Reqs : pc[r] = "invalid" => paid[r] = 0 /\ authEv[r] = 0 /\ execEv[r] = 0
NoOverdraft == treasury >= 0 /\ \A a \in Accts : acct[a] >= 0
NobodyPaid == acct[0] = 0

\* P-DISBURSE-03: every account holds exactly what was committed to it (plus a credit not yet
\* committed), so every wei that left the treasury arrived at the named payee.
ExactCredit == \A a \in Accts : acct[a] = Expected(a)

\* P-DISBURSE-04: a transaction that has locked or written holds the treasury lock.
WritesUnderLock == \A r \in Reqs : pc[r] \in {"locked", "debited", "credited"} => lock = r

\* P-DISBURSE-05: curator pay stops at the first refusal or failure; the payees before it keep
\* exactly their pay, and one irs.disbursement_executed is emitted per committed payment.
PaidPrefix == \A r \in Reqs : /\ pc[r] \in {"refused", "failed"} => paid[r] = idx[r] - 1
                              /\ pc[r] = "done" => paid[r] = Len(Payees(r))
                              /\ paid[r] <= Len(Payees(r))
AuditMatches == \A r \in Reqs : execEv[r] = paid[r] /\ authEv[r] >= paid[r]

AllEnd == <>Ended
=============================================================================
