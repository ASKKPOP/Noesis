------------------------------ MODULE Donation ------------------------------
(* A donation to a Type B treasury is the donor's own wei (D-MONEY-01: no internal mint).
   grid/src/typeb/type-b-treasury-store.ts donate, grid/src/typeb/donation.ts planDonation,
   grid/src/economy/wei-ops.ts debitAccountOnConn.
   Each request runs one transaction, step by step as the code does it:
     LockTreasury  SELECT ... FROM type_b_treasury ... FOR UPDATE
     LockDonor     SELECT ... FROM nous_accounts ... FOR UPDATE, then planDonation
                   (refuse: insufficient_balance -> rollback)
     Debit         debitAccountOnConn
     Credit        UPDATE type_b_treasury SET bios_balance = bios_balance + ?, status = ?
     Commit        commit (treasury.revived emitted after it)
     Fail          any error after the locks -> rollback, undoing what this transaction wrote
   Requests run concurrently; row locks are held until commit or rollback.
   P-DONATE-01..04. *)
EXTENDS Integers, FiniteSets

\* Bounds: NR donations from ND donors to NT Type B treasuries. Treasury 1 starts dormant at 0,
\* the others active at T0. Every donor starts with B wei. Donation r comes from donor
\* ((r-1) mod ND)+1, goes to treasury (((r-1) div ND) mod NT)+1, for MaxAmt - ((r-1) mod MaxAmt)
\* wei, so one donor's donations together can exceed what it holds.
CONSTANTS NR, ND, NT, B, T0, MaxAmt, Threshold

Donors == 1..ND
TypeBs == 1..NT
Reqs == 1..NR
Donor == [r \in Reqs |-> ((r - 1) % ND) + 1]
Target == [r \in Reqs |-> (((r - 1) \div ND) % NT) + 1]
Amount == [r \in Reqs |-> MaxAmt - ((r - 1) % MaxAmt)]
Balance0 == [d \in Donors |-> B]
Dormant0 == {1}
Treasury0 == [t \in TypeBs |-> IF t \in Dormant0 THEN 0 ELSE T0]

VARIABLES bal, tb, st, pc, lockD, lockT, revivals
vars == <<bal, tb, st, pc, lockD, lockT, revivals>>

RECURSIVE SumF(_, _)
SumF(f, S) == IF S = {} THEN 0 ELSE LET x == CHOOSE y \in S : TRUE IN f[x] + SumF(f, S \ {x})

\* Wei a transaction has taken from a donor and not yet put into the treasury.
InFlight == SumF([r \in Reqs |-> IF pc[r] = "debited" THEN Amount[r] ELSE 0], Reqs)
Total == SumF(Balance0, Donors) + SumF(Treasury0, TypeBs)

Init == /\ bal = Balance0
        /\ tb = Treasury0
        /\ st = [t \in TypeBs |-> IF t \in Dormant0 THEN "dormant" ELSE "active"]
        /\ pc = [r \in Reqs |-> "idle"]
        /\ lockD = [d \in Donors |-> 0]
        /\ lockT = [t \in TypeBs |-> 0]
        /\ revivals = 0

Release(r) == /\ lockD' = [d \in Donors |-> IF lockD[d] = r THEN 0 ELSE lockD[d]]
              /\ lockT' = [t \in TypeBs |-> IF lockT[t] = r THEN 0 ELSE lockT[t]]

LockTreasury(r) == /\ pc[r] = "idle" /\ lockT[Target[r]] = 0
                   /\ lockT' = [lockT EXCEPT ![Target[r]] = r]
                   /\ pc' = [pc EXCEPT ![r] = "lockedT"]
                   /\ UNCHANGED <<bal, tb, st, lockD, revivals>>

\* planDonation: refuse when the donor holds less than the amount.
LockDonor(r) == /\ pc[r] = "lockedT" /\ lockD[Donor[r]] = 0
                /\ IF bal[Donor[r]] < Amount[r]
                      THEN /\ pc' = [pc EXCEPT ![r] = "refused"]
                           /\ lockT' = [lockT EXCEPT ![Target[r]] = 0]
                           /\ UNCHANGED lockD
                      ELSE /\ pc' = [pc EXCEPT ![r] = "checked"]
                           /\ lockD' = [lockD EXCEPT ![Donor[r]] = r]
                           /\ UNCHANGED lockT
                /\ UNCHANGED <<bal, tb, st, revivals>>

Debit(r) == /\ pc[r] = "checked"
            /\ bal' = [bal EXCEPT ![Donor[r]] = @ - Amount[r]]
            /\ pc' = [pc EXCEPT ![r] = "debited"]
            /\ UNCHANGED <<tb, st, lockD, lockT, revivals>>

Revive(r) == st[Target[r]] = "dormant" /\ tb[Target[r]] + Amount[r] >= Threshold

\* The status written is remembered in pc so a rollback can restore the old one.
Credit(r) == /\ pc[r] = "debited"
             /\ tb' = [tb EXCEPT ![Target[r]] = @ + Amount[r]]
             /\ st' = [st EXCEPT ![Target[r]] = IF Revive(r) THEN "active" ELSE @]
             /\ pc' = [pc EXCEPT ![r] = IF Revive(r) THEN "creditedR" ELSE "credited"]
             /\ UNCHANGED <<bal, lockD, lockT, revivals>>

Commit(r) == /\ pc[r] \in {"credited", "creditedR"}
             /\ revivals' = revivals + (IF pc[r] = "creditedR" THEN 1 ELSE 0)
             /\ pc' = [pc EXCEPT ![r] = "done"]
             /\ Release(r)
             /\ UNCHANGED <<bal, tb, st>>

\* Rollback undoes exactly what this transaction wrote; nobody else can have written those
\* rows meanwhile, because it holds both locks.
Fail(r) == /\ pc[r] \in {"checked", "debited", "credited", "creditedR"}
           /\ bal' = IF pc[r] = "checked" THEN bal ELSE [bal EXCEPT ![Donor[r]] = @ + Amount[r]]
           /\ tb' = IF pc[r] \in {"credited", "creditedR"} THEN [tb EXCEPT ![Target[r]] = @ - Amount[r]] ELSE tb
           /\ st' = IF pc[r] = "creditedR" THEN [st EXCEPT ![Target[r]] = "dormant"] ELSE st
           /\ pc' = [pc EXCEPT ![r] = "failed"]
           /\ Release(r)
           /\ UNCHANGED revivals

Next == \E r \in Reqs : LockTreasury(r) \/ LockDonor(r) \/ Debit(r) \/ Credit(r) \/ Commit(r) \/ Fail(r)

Ended == \A r \in Reqs : pc[r] \in {"done", "refused", "failed"}
Spec == Init /\ [][Next \/ (Ended /\ UNCHANGED vars)]_vars
        /\ \A r \in Reqs : WF_vars(LockTreasury(r) \/ LockDonor(r) \/ Debit(r) \/ Credit(r) \/ Commit(r))

Pcs == {"idle", "lockedT", "checked", "debited", "credited", "creditedR", "done", "refused", "failed"}
TypeOK == /\ bal \in [Donors -> Int] /\ tb \in [TypeBs -> Int]
          /\ st \in [TypeBs -> {"active", "dormant"}]
          /\ pc \in [Reqs -> Pcs]
          /\ lockD \in [Donors -> Reqs \cup {0}] /\ lockT \in [TypeBs -> Reqs \cup {0}]

\* P-DONATE-01: no wei is created or lost: donors + treasuries + wei mid-transaction is constant,
\* and once no transaction is mid-way, donors + treasuries alone equal the starting total.
Conservation == SumF(bal, Donors) + SumF(tb, TypeBs) + InFlight = Total
SettledConservation == (\A r \in Reqs : pc[r] # "debited") =>
                           SumF(bal, Donors) + SumF(tb, TypeBs) = Total

\* P-DONATE-02: no donor balance ever goes below 0 (a donation it cannot cover is refused).
NoOverdraft == \A d \in Donors : bal[d] >= 0

\* P-DONATE-03: a treasury is dormant only while it holds less than the threshold
\* (it is revived exactly when a donation brings it there), and every revival is counted once.
RevivalRule == \A t \in TypeBs : st[t] = "dormant" => tb[t] < Threshold
RevivalsBounded == revivals <= Cardinality(Dormant0)

\* P-DONATE-04: each row is held by at most one transaction, and a transaction that has written
\* holds both of its rows.
WritesUnderLock == \A r \in Reqs : pc[r] \in {"checked", "debited", "credited", "creditedR"} =>
                       lockD[Donor[r]] = r /\ lockT[Target[r]] = r

\* Liveness: every donation ends (committed, refused or failed).
AllEnd == <>Ended
=============================================================================
