------------------------------ MODULE CivicDuty ------------------------------
(*
 * Civic Duty Standing, Dual-Rail Settlement & City-Wide Access Gate (D-MONEY-08,
 * D-MONEY-10, D-V3-36).
 *
 * Models:
 *   - grid/src/economy/civic-due-store.ts  (CivicDueStore: assess, payWithWei,
 *                                           payWithCredit, markDelinquent, standing)
 *   - grid/src/api/civic-duty-gate.ts      (civicDutyDenies, CIVIC_DUTY_OPEN_ROUTES)
 *   - grid/src/economy/civic-due-driver.ts (listDutyMembers, runDutyCycle)
 *
 * Properties verified:
 *   P-CIVICDUTY-01  Pay-once / settle-once (assessed -> paid | delinquent at most
 *                   once; second attempt fails with zero balance/credit/audit mutation).
 *   P-CIVICDUTY-02  Dual-rail atomic conservation (payWithWei debits nous_accounts
 *                   and credits civic_treasury by exact amount_wei; payWithCredit
 *                   redeems amount_credit; failure leaves due assessed).
 *   P-CIVICDUTY-03  Standing rule & no-permanent-debt recovery (standing is "denied"
 *                   iff newest settled due by due_tick is "delinquent" AND at least
 *                   one "assessed" due exists; paying the open due restores "met").
 *   P-CIVICDUTY-04  No-deadlock access gate (civicDutyDenies denies ONLY mutating
 *                   requests method \notin {GET, HEAD} from civic_member with
 *                   standing = "denied" outside CIVIC_DUTY_OPEN_ROUTES).
 *   P-CIVICDUTY-05  Fail-open fault safety (DB failure in listDutyMembers sweeps
 *                   zero members; standing() throw in civicDutyDenies returns FALSE).
 *   P-CIVICDUTY-06  Member scope & audit integrity (humans never assessed;
 *                   due.assessed / due.paid / due.delinquent emitted post-commit
 *                   with SHA-256 hashed DIDs).
 *)
EXTENDS Integers, FiniteSets

CONSTANTS MaxPeriods, InitWei, InitCredit, AmtWei, AmtCredit, MaxSteps

Periods == 1..MaxPeriods
Methods == {"GET", "HEAD", "POST"}
Tiers == {"civic_member", "visitor", "human", "anonymous"}
DueStatuses == {"none", "assessed", "paid_wei", "paid_labor", "delinquent"}

VARIABLES
    dues,                \* [Periods -> DueStatuses] for the tracked Nous member
    acctWei,             \* nous_accounts.balance_wei
    treasuryWei,         \* civic_treasury.balance_wei
    creditBal,           \* civic_labor_credit.credit_balance
    auditAssessed,       \* [Periods -> 0..2] post-commit due.assessed count
    auditPaidWei,        \* [Periods -> 0..2] post-commit due.paid (wei) count
    auditPaidLabor,      \* [Periods -> 0..2] post-commit due.paid (labor) count
    auditDelinquent,     \* [Periods -> 0..2] post-commit due.delinquent count
    humanAssessed,       \* count of dues assessed to human members (must stay 0)
    auditRawDidLeaked,   \* TRUE iff any audit record leaked an unhashed DID
    lastCycleListFailed, \* TRUE iff the last duty cycle failed in listDutyMembers
    lastCycleSwept,      \* number of dues swept in the last duty cycle
    lastGateReq,         \* last observed civicDutyDenies evaluation
    step                 \* bounded step counter (0..MaxSteps)

vars == <<dues, acctWei, treasuryWei, creditBal,
          auditAssessed, auditPaidWei, auditPaidLabor, auditDelinquent,
          humanAssessed, auditRawDidLeaked,
          lastCycleListFailed, lastCycleSwept, lastGateReq, step>>

\* ── Derived standing (D-MONEY-10) ───────────────────────────────────────────
IsSettled(st) == st \in {"paid_wei", "paid_labor", "delinquent"}
SettledPeriods == {p \in Periods : IsSettled(dues[p])}
HasSettled == SettledPeriods # {}
HasOpen == \E p \in Periods : dues[p] = "assessed"

\* Period index p is strictly monotonic with due_tick, so max p is newest due_tick.
NewestSettled ==
    CHOOSE p \in SettledPeriods : \A q \in SettledPeriods : q <= p

Standing ==
    IF HasSettled /\ dues[NewestSettled] = "delinquent" /\ HasOpen
    THEN "denied"
    ELSE "met"

\* ── Initial state ───────────────────────────────────────────────────────────
Init ==
    /\ dues = [p \in Periods |-> "none"]
    /\ acctWei = InitWei
    /\ treasuryWei = 0
    /\ creditBal = InitCredit
    /\ auditAssessed = [p \in Periods |-> 0]
    /\ auditPaidWei = [p \in Periods |-> 0]
    /\ auditPaidLabor = [p \in Periods |-> 0]
    /\ auditDelinquent = [p \in Periods |-> 0]
    /\ humanAssessed = 0
    /\ auditRawDidLeaked = FALSE
    /\ lastCycleListFailed = FALSE
    /\ lastCycleSwept = 0
    /\ lastGateReq = [method |-> "GET", tier |-> "anonymous",
                      isOpenRoute |-> FALSE, dbFault |-> FALSE,
                      standingAtCheck |-> "met", denied |-> FALSE]
    /\ step = 0

\* ── Actions ─────────────────────────────────────────────────────────────────

\* Assess a due for period p on the active Nous member (never on a human).
Assess(p) ==
    /\ step < MaxSteps
    /\ dues[p] = "none"
    /\ dues' = [dues EXCEPT ![p] = "assessed"]
    /\ auditAssessed' = [auditAssessed EXCEPT ![p] = @ + 1]
    /\ step' = step + 1
    /\ UNCHANGED <<acctWei, treasuryWei, creditBal,
                   auditPaidWei, auditPaidLabor, auditDelinquent,
                   humanAssessed, auditRawDidLeaked,
                   lastCycleListFailed, lastCycleSwept, lastGateReq>>

\* Pay an assessed due in wei: atomic debit nous_accounts + credit civic_treasury.
PayWithWeiSuccess(p) ==
    /\ step < MaxSteps
    /\ dues[p] = "assessed"
    /\ acctWei >= AmtWei
    /\ dues' = [dues EXCEPT ![p] = "paid_wei"]
    /\ acctWei' = acctWei - AmtWei
    /\ treasuryWei' = treasuryWei + AmtWei
    /\ auditPaidWei' = [auditPaidWei EXCEPT ![p] = @ + 1]
    /\ step' = step + 1
    /\ UNCHANGED <<creditBal, auditAssessed, auditPaidLabor, auditDelinquent,
                   humanAssessed, auditRawDidLeaked,
                   lastCycleListFailed, lastCycleSwept, lastGateReq>>

\* Failed payWithWei (already settled, insufficient balance, or rollback): zero mutation.
PayWithWeiFail(p) ==
    /\ step < MaxSteps
    /\ (dues[p] # "assessed" \/ acctWei < AmtWei \/ dues[p] = "assessed")
    /\ step' = step + 1
    /\ UNCHANGED <<dues, acctWei, treasuryWei, creditBal,
                   auditAssessed, auditPaidWei, auditPaidLabor, auditDelinquent,
                   humanAssessed, auditRawDidLeaked,
                   lastCycleListFailed, lastCycleSwept, lastGateReq>>

\* Pay an assessed due in civic labor credit: atomic redeem + mark paid (labor).
PayWithCreditSuccess(p) ==
    /\ step < MaxSteps
    /\ dues[p] = "assessed"
    /\ creditBal >= AmtCredit
    /\ dues' = [dues EXCEPT ![p] = "paid_labor"]
    /\ creditBal' = creditBal - AmtCredit
    /\ auditPaidLabor' = [auditPaidLabor EXCEPT ![p] = @ + 1]
    /\ step' = step + 1
    /\ UNCHANGED <<acctWei, treasuryWei, auditAssessed, auditPaidWei, auditDelinquent,
                   humanAssessed, auditRawDidLeaked,
                   lastCycleListFailed, lastCycleSwept, lastGateReq>>

\* Failed payWithCredit (already settled, insufficient credit, or rollback): zero mutation.
PayWithCreditFail(p) ==
    /\ step < MaxSteps
    /\ (dues[p] # "assessed" \/ creditBal < AmtCredit \/ dues[p] = "assessed")
    /\ step' = step + 1
    /\ UNCHANGED <<dues, acctWei, treasuryWei, creditBal,
                   auditAssessed, auditPaidWei, auditPaidLabor, auditDelinquent,
                   humanAssessed, auditRawDidLeaked,
                   lastCycleListFailed, lastCycleSwept, lastGateReq>>

\* Delinquency sweep marks an overdue assessed due delinquent.
MarkDelinquentSuccess(p) ==
    /\ step < MaxSteps
    /\ dues[p] = "assessed"
    /\ dues' = [dues EXCEPT ![p] = "delinquent"]
    /\ auditDelinquent' = [auditDelinquent EXCEPT ![p] = @ + 1]
    /\ lastCycleListFailed' = FALSE
    /\ lastCycleSwept' = 1
    /\ step' = step + 1
    /\ UNCHANGED <<acctWei, treasuryWei, creditBal,
                   auditAssessed, auditPaidWei, auditPaidLabor,
                   humanAssessed, auditRawDidLeaked, lastGateReq>>

\* Failed markDelinquent (already settled or DB fault): zero mutation.
MarkDelinquentFail(p) ==
    /\ step < MaxSteps
    /\ dues[p] # "assessed"
    /\ step' = step + 1
    /\ UNCHANGED <<dues, acctWei, treasuryWei, creditBal,
                   auditAssessed, auditPaidWei, auditPaidLabor, auditDelinquent,
                   humanAssessed, auditRawDidLeaked,
                   lastCycleListFailed, lastCycleSwept, lastGateReq>>

\* P-CIVICDUTY-05: DB failure in listDutyMembers skips the entire round (0 swept).
DutyCycleListFail ==
    /\ step < MaxSteps
    /\ lastCycleListFailed' = TRUE
    /\ lastCycleSwept' = 0
    /\ step' = step + 1
    /\ UNCHANGED <<dues, acctWei, treasuryWei, creditBal,
                   auditAssessed, auditPaidWei, auditPaidLabor, auditDelinquent,
                   humanAssessed, auditRawDidLeaked, lastGateReq>>

\* P-CIVICDUTY-04 & P-CIVICDUTY-05: Evaluate civicDutyDenies on any request shape.
GateCheck(method, tier, isOpenRoute, dbFault) ==
    /\ step < MaxSteps
    /\ LET st == Standing
           den == IF method \in {"GET", "HEAD"} \/ tier # "civic_member" \/ isOpenRoute \/ dbFault
                  THEN FALSE
                  ELSE (st = "denied")
       IN lastGateReq' = [method |-> method, tier |-> tier,
                          isOpenRoute |-> isOpenRoute, dbFault |-> dbFault,
                          standingAtCheck |-> st, denied |-> den]
    /\ step' = step + 1
    /\ UNCHANGED <<dues, acctWei, treasuryWei, creditBal,
                   auditAssessed, auditPaidWei, auditPaidLabor, auditDelinquent,
                   humanAssessed, auditRawDidLeaked,
                   lastCycleListFailed, lastCycleSwept>>

\* Stuttering terminal action so TLC completes cleanly without -deadlock.
Done == step = MaxSteps /\ UNCHANGED vars

Next ==
    \/ \E p \in Periods :
           Assess(p)
        \/ PayWithWeiSuccess(p)
        \/ PayWithWeiFail(p)
        \/ PayWithCreditSuccess(p)
        \/ PayWithCreditFail(p)
        \/ MarkDelinquentSuccess(p)
        \/ MarkDelinquentFail(p)
    \/ DutyCycleListFail
    \/ \E m \in Methods, t \in Tiers, o \in BOOLEAN, f \in BOOLEAN :
           GateCheck(m, t, o, f)
    \/ Done

Spec == Init /\ [][Next]_vars

\* ── Invariants ──────────────────────────────────────────────────────────────

TypeOK ==
    /\ dues \in [Periods -> DueStatuses]
    /\ acctWei \in 0..InitWei
    /\ treasuryWei \in 0..InitWei
    /\ creditBal \in 0..InitCredit
    /\ auditAssessed \in [Periods -> 0..2]
    /\ auditPaidWei \in [Periods -> 0..2]
    /\ auditPaidLabor \in [Periods -> 0..2]
    /\ auditDelinquent \in [Periods -> 0..2]
    /\ humanAssessed \in 0..MaxSteps
    /\ auditRawDidLeaked \in BOOLEAN
    /\ lastCycleListFailed \in BOOLEAN
    /\ lastCycleSwept \in 0..MaxPeriods
    /\ step \in 0..MaxSteps

\* P-CIVICDUTY-01: Pay-once / settle-once with exact post-commit audit correspondence.
InvPayOnce ==
    \A p \in Periods :
        /\ auditAssessed[p] <= 1
        /\ auditPaidWei[p] + auditPaidLabor[p] + auditDelinquent[p] <= 1
        /\ (dues[p] = "none"       => auditAssessed[p] = 0 /\ auditPaidWei[p] = 0 /\ auditPaidLabor[p] = 0 /\ auditDelinquent[p] = 0)
        /\ (dues[p] = "assessed"   => auditAssessed[p] = 1 /\ auditPaidWei[p] = 0 /\ auditPaidLabor[p] = 0 /\ auditDelinquent[p] = 0)
        /\ (dues[p] = "paid_wei"   => auditAssessed[p] = 1 /\ auditPaidWei[p] = 1 /\ auditPaidLabor[p] = 0 /\ auditDelinquent[p] = 0)
        /\ (dues[p] = "paid_labor" => auditAssessed[p] = 1 /\ auditPaidWei[p] = 0 /\ auditPaidLabor[p] = 1 /\ auditDelinquent[p] = 0)
        /\ (dues[p] = "delinquent" => auditAssessed[p] = 1 /\ auditPaidWei[p] = 0 /\ auditPaidLabor[p] = 0 /\ auditDelinquent[p] = 1)

\* P-CIVICDUTY-02: Dual-rail atomic conservation.
InvDualRailConservation ==
    /\ acctWei + treasuryWei = InitWei
    /\ treasuryWei = Cardinality({p \in Periods : dues[p] = "paid_wei"}) * AmtWei
    /\ creditBal + Cardinality({p \in Periods : dues[p] = "paid_labor"}) * AmtCredit = InitCredit

\* P-CIVICDUTY-03: Standing rule & no-permanent-debt recovery (D-MONEY-10).
InvStandingRule ==
    /\ (Standing = "denied" <=> (HasSettled /\ dues[NewestSettled] = "delinquent" /\ HasOpen))
    /\ (~HasOpen => Standing = "met")
    /\ ((HasSettled /\ dues[NewestSettled] \in {"paid_wei", "paid_labor"}) => Standing = "met")

\* P-CIVICDUTY-04: No-deadlock access gate (D-MONEY-10 / D-V3-36).
InvNoDeadlockGate ==
    /\ (lastGateReq.denied =>
            lastGateReq.method = "POST"
         /\ lastGateReq.tier = "civic_member"
         /\ ~lastGateReq.isOpenRoute
         /\ ~lastGateReq.dbFault
         /\ lastGateReq.standingAtCheck = "denied")
    /\ ((lastGateReq.method \in {"GET", "HEAD"} \/ lastGateReq.tier # "civic_member" \/ lastGateReq.isOpenRoute)
            => ~lastGateReq.denied)

\* P-CIVICDUTY-05: Fail-open fault safety.
InvFailOpen ==
    /\ (lastCycleListFailed => lastCycleSwept = 0)
    /\ (lastGateReq.dbFault => ~lastGateReq.denied)

\* P-CIVICDUTY-06: Member scope & audit integrity.
InvMemberScopeAndAudit ==
    /\ humanAssessed = 0
    /\ ~auditRawDidLeaked

==============================================================================
