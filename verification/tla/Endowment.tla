------------------------------ MODULE Endowment ------------------------------
(* Endowing a Type B moves the Grid's own wei out of the civic treasury
   (D-MONEY-01: no internal mint).
   grid/src/typeb/type-b-treasury-store.ts endow, grid/src/typeb/endowment.ts planEndowment,
   grid/src/economy/wei-ops.ts debitTreasuryWeiOnConn.
   Each request runs one transaction, step by step as the code does it:
     LockTypeB   SELECT ... FROM type_b_treasury ... FOR UPDATE (the row may not exist yet)
     LockCivic   SELECT ... FROM civic_treasury ... FOR UPDATE, then planEndowment
                 (refuse: insufficient_treasury_wei -> rollback)
     Debit       debitTreasuryWeiOnConn
     Credit      INSERT ... ON DUPLICATE KEY UPDATE bios_balance = bios_balance + ?, status 'active'
     Commit      commit (treasury.endowment_granted emitted after it)
     Fail        any error after the locks -> rollback, undoing what this transaction wrote
   Requests run concurrently; row locks are held until commit or rollback.
   P-ENDOW-01..04. *)
EXTENDS Integers, FiniteSets

\* Bounds: NR endowments to NT Type Bs from one civic treasury holding C0. Type B 1 has no row
\* yet (endow creates it), Type B 2 is dormant at 0, others active at T0. Endowment r goes to
\* Type B ((r-1) mod NT)+1 for MaxAmt - ((r-1) mod MaxAmt) wei, so together they exceed C0.
CONSTANTS NR, NT, C0, T0, MaxAmt

TypeBs == 1..NT
Reqs == 1..NR
Target == [r \in Reqs |-> ((r - 1) % NT) + 1]
Amount == [r \in Reqs |-> MaxAmt - ((r - 1) % MaxAmt)]
Treasury0 == [t \in TypeBs |-> IF t <= 2 THEN 0 ELSE T0]
Status0 == [t \in TypeBs |-> IF t = 1 THEN "none" ELSE IF t = 2 THEN "dormant" ELSE "active"]

VARIABLES civic, tb, st, pc, oldSt, lockC, lockT, grants
vars == <<civic, tb, st, pc, oldSt, lockC, lockT, grants>>

RECURSIVE SumF(_, _)
SumF(f, S) == IF S = {} THEN 0 ELSE LET x == CHOOSE y \in S : TRUE IN f[x] + SumF(f, S \ {x})

\* Wei a transaction has taken from the civic treasury and not yet put into the Type B.
InFlight == SumF([r \in Reqs |-> IF pc[r] = "debited" THEN Amount[r] ELSE 0], Reqs)
Total == C0 + SumF(Treasury0, TypeBs)

Init == /\ civic = C0
        /\ tb = Treasury0
        /\ st = Status0
        /\ pc = [r \in Reqs |-> "idle"]
        /\ oldSt = [r \in Reqs |-> "none"]
        /\ lockC = 0
        /\ lockT = [t \in TypeBs |-> 0]
        /\ grants = 0

Release(r) == /\ lockC' = IF lockC = r THEN 0 ELSE lockC
              /\ lockT' = [t \in TypeBs |-> IF lockT[t] = r THEN 0 ELSE lockT[t]]

LockTypeB(r) == /\ pc[r] = "idle" /\ lockT[Target[r]] = 0
                /\ lockT' = [lockT EXCEPT ![Target[r]] = r]
                /\ pc' = [pc EXCEPT ![r] = "lockedT"]
                /\ UNCHANGED <<civic, tb, st, oldSt, lockC, grants>>

\* planEndowment: refuse when the civic treasury holds less than the amount.
LockCivic(r) == /\ pc[r] = "lockedT" /\ lockC = 0
                /\ IF civic < Amount[r]
                      THEN /\ pc' = [pc EXCEPT ![r] = "refused"]
                           /\ lockT' = [lockT EXCEPT ![Target[r]] = 0]
                           /\ UNCHANGED lockC
                      ELSE /\ pc' = [pc EXCEPT ![r] = "checked"]
                           /\ lockC' = r
                           /\ UNCHANGED lockT
                /\ UNCHANGED <<civic, tb, st, oldSt, grants>>

Debit(r) == /\ pc[r] = "checked"
            /\ civic' = civic - Amount[r]
            /\ pc' = [pc EXCEPT ![r] = "debited"]
            /\ UNCHANGED <<tb, st, oldSt, lockC, lockT, grants>>

\* The old status is remembered so a rollback can restore it (or delete a created row).
Credit(r) == /\ pc[r] = "debited"
             /\ tb' = [tb EXCEPT ![Target[r]] = @ + Amount[r]]
             /\ st' = [st EXCEPT ![Target[r]] = "active"]
             /\ oldSt' = [oldSt EXCEPT ![r] = st[Target[r]]]
             /\ pc' = [pc EXCEPT ![r] = "credited"]
             /\ UNCHANGED <<civic, lockC, lockT, grants>>

Commit(r) == /\ pc[r] = "credited"
             /\ grants' = grants + 1
             /\ pc' = [pc EXCEPT ![r] = "done"]
             /\ Release(r)
             /\ UNCHANGED <<civic, tb, st, oldSt>>

\* Rollback undoes exactly what this transaction wrote; nobody else can have written those
\* rows meanwhile, because it holds both locks.
Fail(r) == /\ pc[r] \in {"checked", "debited", "credited"}
           /\ civic' = IF pc[r] = "checked" THEN civic ELSE civic + Amount[r]
           /\ tb' = IF pc[r] = "credited" THEN [tb EXCEPT ![Target[r]] = @ - Amount[r]] ELSE tb
           /\ st' = IF pc[r] = "credited" THEN [st EXCEPT ![Target[r]] = oldSt[r]] ELSE st
           /\ pc' = [pc EXCEPT ![r] = "failed"]
           /\ Release(r)
           /\ UNCHANGED <<oldSt, grants>>

Next == \E r \in Reqs : LockTypeB(r) \/ LockCivic(r) \/ Debit(r) \/ Credit(r) \/ Commit(r) \/ Fail(r)

Ended == \A r \in Reqs : pc[r] \in {"done", "refused", "failed"}
Spec == Init /\ [][Next \/ (Ended /\ UNCHANGED vars)]_vars
        /\ \A r \in Reqs : WF_vars(LockTypeB(r) \/ LockCivic(r) \/ Debit(r) \/ Credit(r) \/ Commit(r))

Pcs == {"idle", "lockedT", "checked", "debited", "credited", "done", "refused", "failed"}
Sts == {"none", "active", "low_power", "dormant"}
TypeOK == /\ civic \in Int /\ tb \in [TypeBs -> Int]
          /\ st \in [TypeBs -> Sts] /\ oldSt \in [Reqs -> Sts]
          /\ pc \in [Reqs -> Pcs]
          /\ lockC \in Reqs \cup {0} /\ lockT \in [TypeBs -> Reqs \cup {0}]

\* P-ENDOW-01: no wei is created or lost: civic + Type Bs + wei mid-transaction is constant, and
\* once no transaction is mid-way, civic + Type Bs alone equal the starting total.
Conservation == civic + SumF(tb, TypeBs) + InFlight = Total
SettledConservation == (\A r \in Reqs : pc[r] # "debited") => civic + SumF(tb, TypeBs) = Total

\* P-ENDOW-02: the civic treasury never goes below 0 (an endowment it cannot cover is refused).
NoOverdraft == civic >= 0

\* P-ENDOW-03: every committed endowment is granted once, and a Type B that has received
\* committed wei is active (a row that does not exist holds nothing).
GrantsCounted == grants = Cardinality({r \in Reqs : pc[r] = "done"})
NoneHoldsNothing == \A t \in TypeBs : st[t] = "none" => tb[t] = 0
DoneIsActive == \A r \in Reqs : pc[r] = "done" => st[Target[r]] = "active"

\* P-ENDOW-04: each row is held by at most one transaction, and a transaction that has written
\* holds both of its rows.
WritesUnderLock == \A r \in Reqs : pc[r] \in {"checked", "debited", "credited"} =>
                       lockC = r /\ lockT[Target[r]] = r

\* Liveness: every endowment ends (committed, refused or failed).
AllEnd == <>Ended
=============================================================================
