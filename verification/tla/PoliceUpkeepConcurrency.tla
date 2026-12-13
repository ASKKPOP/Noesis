---------------------- MODULE PoliceUpkeepConcurrency ----------------------
(*
 * P-POLICE-07, P-POLICE-08, P-UPKEEPCONC-01
 *
 * Models:
 *   1. Atomic claim on PoliceStore.openInvestigation (P-POLICE-08):
 *      concurrent workers that both pass the route pre-check on a 'filed'
 *      complaint race on the DB transaction; at most one claims 'filed' ->
 *      'investigating' and inserts an investigation.
 *   2. Atomic claim on PoliceStore.fileCharges (P-POLICE-07):
 *      concurrent workers that both pass the route pre-check on an 'open'
 *      investigation race on the DB transaction; at most one claims 'open' ->
 *      'closed' and inserts a charge (preventing double jeopardy / jury-shopping).
 *   3. Single-flight guard on onUpkeepTick (P-UPKEEPCONC-01):
 *      while a sweep is in-flight (suspended awaiting chargeToTreasury),
 *      overlapping tick callbacks return immediately without double-charging
 *      or double-decaying any due parcel.
 *)
EXTENDS Naturals

CONSTANTS Complaints, Workers, MaxSteps

VARIABLES
    step,
    complaintStatus,    \* c -> "filed" | "investigating" | "charged"
    invCount,           \* c -> Nat (number of investigations opened for complaint c)
    invStatus,          \* c -> "none" | "open" | "closed"
    chargeCount,        \* c -> Nat (number of charges filed on c's investigation)
    pendingInv,         \* w -> "none" | c (worker passed pre-check to openInvestigation)
    pendingCharge,      \* w -> "none" | c (worker passed pre-check to fileCharges)
    upkeepInFlight,     \* BOOLEAN (WeakSet single-flight guard for this registry)
    parcelDue,          \* BOOLEAN (whether parcel is due in current period)
    chargesThisPeriod,  \* Nat
    decaysThisPeriod    \* Nat

vars == <<step, complaintStatus, invCount, invStatus, chargeCount,
          pendingInv, pendingCharge, upkeepInFlight, parcelDue,
          chargesThisPeriod, decaysThisPeriod>>

Init ==
    /\ step = 0
    /\ complaintStatus = [c \in Complaints |-> "filed"]
    /\ invCount = [c \in Complaints |-> 0]
    /\ invStatus = [c \in Complaints |-> "none"]
    /\ chargeCount = [c \in Complaints |-> 0]
    /\ pendingInv = [w \in Workers |-> "none"]
    /\ pendingCharge = [w \in Workers |-> "none"]
    /\ upkeepInFlight = FALSE
    /\ parcelDue = TRUE
    /\ chargesThisPeriod = 0
    /\ decaysThisPeriod = 0

\* ── P-POLICE-08: Concurrent openInvestigation ────────────────────────────────

\* Route pre-check observes complaint in "filed" status (stale read possible under concurrency).
PrecheckInvestigate(w, c) ==
    /\ step < MaxSteps
    /\ pendingInv[w] = "none"
    /\ complaintStatus[c] = "filed"
    /\ step' = step + 1
    /\ pendingInv' = [pendingInv EXCEPT ![w] = c]
    /\ UNCHANGED <<complaintStatus, invCount, invStatus, chargeCount,
                   pendingCharge, upkeepInFlight, parcelDue,
                   chargesThisPeriod, decaysThisPeriod>>

\* Atomic transaction in PoliceStore.openInvestigation:
\* UPDATE police_complaints SET status='investigating' WHERE ... AND status='filed'
\* If affectedRows = 1, insert investigation; else rollback & ComplaintNotOpenError.
CommitInvestigate(w) ==
    /\ step < MaxSteps
    /\ pendingInv[w] /= "none"
    /\ LET c == pendingInv[w]
       IN IF complaintStatus[c] = "filed" THEN
              /\ complaintStatus' = [complaintStatus EXCEPT ![c] = "investigating"]
              /\ invCount' = [invCount EXCEPT ![c] = @ + 1]
              /\ invStatus' = [invStatus EXCEPT ![c] = "open"]
          ELSE
              UNCHANGED <<complaintStatus, invCount, invStatus>>
    /\ pendingInv' = [pendingInv EXCEPT ![w] = "none"]
    /\ step' = step + 1
    /\ UNCHANGED <<chargeCount, pendingCharge, upkeepInFlight, parcelDue,
                   chargesThisPeriod, decaysThisPeriod>>

\* ── P-POLICE-07: Concurrent fileCharges ──────────────────────────────────────

\* Route pre-check observes investigation in "open" status (stale read possible under concurrency).
PrecheckCharge(w, c) ==
    /\ step < MaxSteps
    /\ pendingCharge[w] = "none"
    /\ invStatus[c] = "open"
    /\ step' = step + 1
    /\ pendingCharge' = [pendingCharge EXCEPT ![w] = c]
    /\ UNCHANGED <<complaintStatus, invCount, invStatus, chargeCount,
                   pendingInv, upkeepInFlight, parcelDue,
                   chargesThisPeriod, decaysThisPeriod>>

\* Atomic transaction in PoliceStore.fileCharges:
\* UPDATE police_investigations SET status='closed' WHERE ... AND status='open'
\* If affectedRows = 1, insert charge & mark complaint 'charged'; else rollback & InvestigationNotOpenError.
CommitCharge(w) ==
    /\ step < MaxSteps
    /\ pendingCharge[w] /= "none"
    /\ LET c == pendingCharge[w]
       IN IF invStatus[c] = "open" THEN
              /\ invStatus' = [invStatus EXCEPT ![c] = "closed"]
              /\ chargeCount' = [chargeCount EXCEPT ![c] = @ + 1]
              /\ complaintStatus' = [complaintStatus EXCEPT ![c] = "charged"]
          ELSE
              UNCHANGED <<invStatus, chargeCount, complaintStatus>>
    /\ pendingCharge' = [pendingCharge EXCEPT ![w] = "none"]
    /\ step' = step + 1
    /\ UNCHANGED <<invCount, pendingInv, upkeepInFlight, parcelDue,
                   chargesThisPeriod, decaysThisPeriod>>

\* ── P-UPKEEPCONC-01: Overlapping onUpkeepTick single-flight guard ──────────

StartUpkeepSweep ==
    /\ step < MaxSteps
    /\ ~upkeepInFlight
    /\ parcelDue
    /\ upkeepInFlight' = TRUE
    /\ step' = step + 1
    /\ UNCHANGED <<complaintStatus, invCount, invStatus, chargeCount,
                   pendingInv, pendingCharge, parcelDue,
                   chargesThisPeriod, decaysThisPeriod>>

\* Overlapping tick arrives while sweep is in-flight: WeakSet guard returns immediately.
OverlapUpkeepTick ==
    /\ step < MaxSteps
    /\ upkeepInFlight
    /\ step' = step + 1
    /\ UNCHANGED <<complaintStatus, invCount, invStatus, chargeCount,
                   pendingInv, pendingCharge, upkeepInFlight, parcelDue,
                   chargesThisPeriod, decaysThisPeriod>>

\* In-flight sweep completes funded charge and releases guard.
CompleteUpkeepCharge ==
    /\ step < MaxSteps
    /\ upkeepInFlight
    /\ chargesThisPeriod' = chargesThisPeriod + 1
    /\ parcelDue' = FALSE
    /\ upkeepInFlight' = FALSE
    /\ step' = step + 1
    /\ UNCHANGED <<complaintStatus, invCount, invStatus, chargeCount,
                   pendingInv, pendingCharge, decaysThisPeriod>>

\* In-flight sweep hits insufficient_balance, advances decay once, and releases guard.
CompleteUpkeepDecay ==
    /\ step < MaxSteps
    /\ upkeepInFlight
    /\ decaysThisPeriod' = decaysThisPeriod + 1
    /\ parcelDue' = FALSE
    /\ upkeepInFlight' = FALSE
    /\ step' = step + 1
    /\ UNCHANGED <<complaintStatus, invCount, invStatus, chargeCount,
                   pendingInv, pendingCharge, chargesThisPeriod>>

\* Next upkeep period boundary arrives after previous sweep settled.
AdvancePeriod ==
    /\ step < MaxSteps
    /\ ~upkeepInFlight
    /\ ~parcelDue
    /\ parcelDue' = TRUE
    /\ chargesThisPeriod' = 0
    /\ decaysThisPeriod' = 0
    /\ step' = step + 1
    /\ UNCHANGED <<complaintStatus, invCount, invStatus, chargeCount,
                   pendingInv, pendingCharge, upkeepInFlight>>

Done ==
    /\ step = MaxSteps
    /\ UNCHANGED vars

Next ==
    \/ \E w \in Workers, c \in Complaints : PrecheckInvestigate(w, c)
    \/ \E w \in Workers : CommitInvestigate(w)
    \/ \E w \in Workers, c \in Complaints : PrecheckCharge(w, c)
    \/ \E w \in Workers : CommitCharge(w)
    \/ StartUpkeepSweep
    \/ OverlapUpkeepTick
    \/ CompleteUpkeepCharge
    \/ CompleteUpkeepDecay
    \/ AdvancePeriod
    \/ Done

Spec == Init /\ [][Next]_vars

\* ── Invariants ───────────────────────────────────────────────────────────────

AtMostOneInvestigationPerComplaint ==
    \A c \in Complaints : invCount[c] <= 1

AtMostOneChargePerInvestigation ==
    \A c \in Complaints : chargeCount[c] <= 1

ClosedInvestigationMatchesCharge ==
    \A c \in Complaints : (chargeCount[c] = 1) => (invStatus[c] = "closed" /\ complaintStatus[c] = "charged")

SingleFlightUpkeepNoDoubleCharge ==
    /\ chargesThisPeriod <= 1
    /\ decaysThisPeriod <= 1
    /\ chargesThisPeriod + decaysThisPeriod <= 1

=============================================================================
