------------------------------ MODULE Stipend ------------------------------
(* A Type B's daily compute stipend is paid to the Grid's civic treasury: no wei is destroyed
   (D-MONEY-01; operator decision 2026-12-04, D-MONEY-13).
   grid/src/typeb/type-b-treasury-store.ts payStipend, grid/src/typeb/stipend.ts planStipend,
   grid/src/economy/wei-ops.ts creditTreasuryWeiOnConn.
   Each request runs one transaction, step by step as the code does it:
     LockTypeB  SELECT ... FROM type_b_treasury ... FOR UPDATE, then planStipend
     Take       UPDATE type_b_treasury SET bios_balance = bios_balance - moved, status = ?
     Give       creditTreasuryWeiOnConn (INSERT ... ON DUPLICATE KEY: locks the civic row)
     Commit     commit (treasury.stipend_paid and transitions emitted after it)
     Fail       any error after the lock -> rollback, undoing what this transaction wrote
   Stipends and endowments run concurrently against the same rows; both lock the Type B row
   first and the civic row second, so there is no lock cycle. Here endowments are folded in as
   concurrent writers of the civic treasury (Endowment.tla covers them in full).
   P-STIPEND-01..04. *)
EXTENDS Integers, FiniteSets

\* Bounds: NR stipends to NT Type Bs (Type B t starts with Bal0[t]); stipend r goes to Type B
\* ((r-1) mod NT)+1 for MaxAmt - ((r-1) mod MaxAmt) wei. LP is the low-power multiplier
\* (3 months x 30 days in the code; small here so every status is reached).
CONSTANTS NR, NT, C0, MaxAmt, LP, B1, B2

TypeBs == 1..NT
Reqs == 1..NR
Target == [r \in Reqs |-> ((r - 1) % NT) + 1]
Amount == [r \in Reqs |-> MaxAmt - ((r - 1) % MaxAmt)]
Bal0 == [t \in TypeBs |-> IF t = 1 THEN B1 ELSE B2]
Min(a, b) == IF a < b THEN a ELSE b
StatusOf(after, s) == IF after = 0 THEN "dormant" ELSE IF after < LP * s THEN "low_power" ELSE "active"

VARIABLES civic, tb, st, pc, moved, oldSt, lockC, lockT, lowPowerEvents, dormancyEvents
vars == <<civic, tb, st, pc, moved, oldSt, lockC, lockT, lowPowerEvents, dormancyEvents>>

RECURSIVE SumF(_, _)
SumF(f, S) == IF S = {} THEN 0 ELSE LET x == CHOOSE y \in S : TRUE IN f[x] + SumF(f, S \ {x})

InFlight == SumF([r \in Reqs |-> IF pc[r] = "taken" THEN moved[r] ELSE 0], Reqs)
Total == C0 + SumF(Bal0, TypeBs)

Init == /\ civic = C0
        /\ tb = Bal0
        /\ st = [t \in TypeBs |-> StatusOf(Bal0[t], 1)]
        /\ pc = [r \in Reqs |-> "idle"]
        /\ moved = [r \in Reqs |-> 0]
        /\ oldSt = [r \in Reqs |-> "active"]
        /\ lockC = 0
        /\ lockT = [t \in TypeBs |-> 0]
        /\ lowPowerEvents = 0
        /\ dormancyEvents = 0

Release(r) == /\ lockC' = IF lockC = r THEN 0 ELSE lockC
              /\ lockT' = [t \in TypeBs |-> IF lockT[t] = r THEN 0 ELSE lockT[t]]

\* planStipend: the amount moved is the stipend, or the whole balance when it holds less.
LockTypeB(r) == /\ pc[r] = "idle" /\ lockT[Target[r]] = 0
                /\ lockT' = [lockT EXCEPT ![Target[r]] = r]
                /\ moved' = [moved EXCEPT ![r] = Min(tb[Target[r]], Amount[r])]
                /\ pc' = [pc EXCEPT ![r] = "locked"]
                /\ UNCHANGED <<civic, tb, st, oldSt, lockC, lowPowerEvents, dormancyEvents>>

Take(r) == /\ pc[r] = "locked"
           /\ tb' = [tb EXCEPT ![Target[r]] = @ - moved[r]]
           /\ st' = [st EXCEPT ![Target[r]] = StatusOf(tb[Target[r]] - moved[r], Amount[r])]
           /\ oldSt' = [oldSt EXCEPT ![r] = st[Target[r]]]
           /\ pc' = [pc EXCEPT ![r] = "taken"]
           /\ UNCHANGED <<civic, moved, lockC, lockT, lowPowerEvents, dormancyEvents>>

\* Nothing moved: no credit (the code skips creditTreasuryWeiOnConn).
Give(r) == /\ pc[r] = "taken" /\ (moved[r] = 0 \/ lockC = 0)
           /\ civic' = civic + moved[r]
           /\ lockC' = IF moved[r] = 0 THEN lockC ELSE r
           /\ pc' = [pc EXCEPT ![r] = "given"]
           /\ UNCHANGED <<tb, st, moved, oldSt, lockT, lowPowerEvents, dormancyEvents>>

Commit(r) == /\ pc[r] = "given"
             /\ dormancyEvents' = dormancyEvents + (IF st[Target[r]] = "dormant" THEN 1 ELSE 0)
             /\ lowPowerEvents' = lowPowerEvents + (IF st[Target[r]] = "low_power" /\ oldSt[r] = "active" THEN 1 ELSE 0)
             /\ pc' = [pc EXCEPT ![r] = "done"]
             /\ Release(r)
             /\ UNCHANGED <<civic, tb, st, moved, oldSt>>

Fail(r) == /\ pc[r] \in {"locked", "taken", "given"}
           /\ tb' = IF pc[r] = "locked" THEN tb ELSE [tb EXCEPT ![Target[r]] = @ + moved[r]]
           /\ st' = IF pc[r] = "locked" THEN st ELSE [st EXCEPT ![Target[r]] = oldSt[r]]
           /\ civic' = IF pc[r] = "given" THEN civic - moved[r] ELSE civic
           /\ pc' = [pc EXCEPT ![r] = "failed"]
           /\ Release(r)
           /\ UNCHANGED <<moved, oldSt, lowPowerEvents, dormancyEvents>>

\* A concurrent endowment of 1 wei from the civic treasury into Type B 1 (Endowment.tla), so the
\* stipend's credit and the endowment's debit interleave on the civic row.
VARIABLE endowPc
EndowDebit == /\ endowPc = "idle" /\ lockT[1] = 0 /\ lockC = 0 /\ civic >= 1
              /\ civic' = civic - 1 /\ tb' = [tb EXCEPT ![1] = @ + 1]
              /\ st' = [st EXCEPT ![1] = "active"]
              /\ endowPc' = "done"
              /\ UNCHANGED <<pc, moved, oldSt, lockC, lockT, lowPowerEvents, dormancyEvents>>

AllVars == <<vars, endowPc>>
Init2 == Init /\ endowPc = "idle"
Next == \/ \E r \in Reqs : (LockTypeB(r) \/ Take(r) \/ Give(r) \/ Commit(r) \/ Fail(r)) /\ UNCHANGED endowPc
        \/ EndowDebit

Ended == \A r \in Reqs : pc[r] \in {"done", "failed"}
Spec == Init2 /\ [][Next \/ (Ended /\ UNCHANGED AllVars)]_AllVars
        /\ \A r \in Reqs : WF_AllVars((LockTypeB(r) \/ Take(r) \/ Give(r) \/ Commit(r)) /\ UNCHANGED endowPc)

Pcs == {"idle", "locked", "taken", "given", "done", "failed"}
TypeOK == /\ civic \in Int /\ tb \in [TypeBs -> Int] /\ moved \in [Reqs -> Int]
          /\ st \in [TypeBs -> {"active", "low_power", "dormant"}]
          /\ pc \in [Reqs -> Pcs] /\ lockC \in Reqs \cup {0} /\ lockT \in [TypeBs -> Reqs \cup {0}]

\* P-STIPEND-01: no wei is created or lost.
Conservation == civic + SumF(tb, TypeBs) + InFlight = Total
SettledConservation == (\A r \in Reqs : pc[r] # "taken") => civic + SumF(tb, TypeBs) = Total

\* P-STIPEND-02: no treasury goes below 0, and a stipend never moves more than asked.
NoOverdraft == civic >= 0 /\ \A t \in TypeBs : tb[t] >= 0
MovedBounded == \A r \in Reqs : 0 <= moved[r] /\ moved[r] <= Amount[r]

\* P-STIPEND-03: a treasury is dormant only while it holds nothing (a stipend that leaves it
\* at 0 makes it dormant; an endowment makes it active again).
DormantHoldsNothing == \A t \in TypeBs : st[t] = "dormant" => tb[t] = 0

\* P-STIPEND-04: a transaction that has written holds its Type B row (and the civic row once
\* it has credited it).
WritesUnderLock == \A r \in Reqs : /\ pc[r] \in {"taken", "given"} => lockT[Target[r]] = r
                                   /\ (pc[r] = "given" /\ moved[r] > 0) => lockC = r

AllEnd == <>Ended
=============================================================================
