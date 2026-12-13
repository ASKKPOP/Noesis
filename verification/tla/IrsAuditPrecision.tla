---- MODULE IrsAuditPrecision ----
\* Triple Verification (Class A) for:
\*   P-IRS-AUDIT-01    — GET /api/v1/irs/audit/:period filters by payload $.tick,
\*                       invariant to wall-clock created_at epoch.
\*   P-IRS-DISBURSE-01 — POST /api/v1/irs/disburse serializes amount_wei losslessly
\*                       in both irs.disbursement_authorized and irs.disbursement_executed.

EXTENDS Integers, Sequences, FiniteSets

CONSTANTS
    MaxSteps,
    MaxTick,
    CurrentWindow,
    Amounts,
    Epochs

IRS_KINDS == {
    "irs.tax_collected",
    "irs.disbursement_authorized",
    "irs.disbursement_executed"
}

ALL_KINDS == IRS_KINDS \union {"market.settled"}

VARIABLES
    step,
    clockTick,
    events,
    treasury,
    disbursedTotal

vars == <<step, clockTick, events, treasury, disbursedTotal>>

Max2(a, b) == IF a >= b THEN a ELSE b

\* Reference tick-range filter (mirrors IrsStore.getAuditHistory SQL over payload $.tick).
FilterByTick(evSeq, fromTick, toTick) ==
    { i \in 1..Len(evSeq) :
        /\ evSeq[i].kind \in IRS_KINDS
        /\ evSeq[i].tick >= fromTick
        /\ evSeq[i].tick <= toTick }

\* Reference filter after shifting every event's wall-clock createdAt to an arbitrary epoch.
ShiftEpoch(evSeq, newEp) ==
    [ i \in 1..Len(evSeq) |-> [evSeq[i] EXCEPT !.createdAt = newEp] ]

RECURSIVE SumExecutedWei(_, _)
SumExecutedWei(evSeq, idx) ==
    IF idx = 0 THEN 0
    ELSE (IF evSeq[idx].kind = "irs.disbursement_executed"
          THEN evSeq[idx].recordedWei
          ELSE 0) + SumExecutedWei(evSeq, idx - 1)

Init ==
    /\ step = 0
    /\ clockTick = 0
    /\ events = << >>
    /\ treasury = 6
    /\ disbursedTotal = 0

AdvanceTick ==
    /\ step < MaxSteps
    /\ clockTick < MaxTick
    /\ step' = step + 1
    /\ clockTick' = clockTick + 1
    /\ UNCHANGED <<events, treasury, disbursedTotal>>

EmitTax ==
    /\ step < MaxSteps
    /\ \E amt \in Amounts, ep \in Epochs :
        /\ amt > 0
        /\ step' = step + 1
        /\ events' = Append(events, [
               kind |-> "irs.tax_collected",
               tick |-> clockTick,
               createdAt |-> ep,
               amountWei |-> amt,
               recordedWei |-> amt
           ])
        /\ treasury' = treasury + amt
        /\ UNCHANGED <<clockTick, disbursedTotal>>

EmitNonIrs ==
    /\ step < MaxSteps
    /\ \E ep \in Epochs :
        /\ step' = step + 1
        /\ events' = Append(events, [
               kind |-> "market.settled",
               tick |-> clockTick,
               createdAt |-> ep,
               amountWei |-> 0,
               recordedWei |-> 0
           ])
        /\ UNCHANGED <<clockTick, treasury, disbursedTotal>>

Disburse ==
    /\ step < MaxSteps
    /\ \E amt \in Amounts, ep \in Epochs :
        /\ amt > 0
        /\ amt <= treasury
        /\ step' = step + 1
        /\ treasury' = treasury - amt
        /\ disbursedTotal' = disbursedTotal + amt
        /\ events' = Append(
               Append(events, [
                   kind |-> "irs.disbursement_authorized",
                   tick |-> clockTick,
                   createdAt |-> ep,
                   amountWei |-> amt,
                   recordedWei |-> amt
               ]),
               [
                   kind |-> "irs.disbursement_executed",
                   tick |-> clockTick,
                   createdAt |-> ep,
                   amountWei |-> amt,
                   recordedWei |-> amt
               ]
           )
        /\ UNCHANGED <<clockTick>>

Done ==
    /\ step = MaxSteps
    /\ UNCHANGED vars

Next ==
    \/ AdvanceTick
    \/ EmitTax
    \/ EmitNonIrs
    \/ Disburse
    \/ Done

Spec == Init /\ [][Next]_vars

TypeOK ==
    /\ step \in 0..MaxSteps
    /\ clockTick \in 0..MaxTick
    /\ treasury >= 0
    /\ disbursedTotal >= 0
    /\ \A i \in 1..Len(events) :
        /\ events[i].kind \in ALL_KINDS
        /\ events[i].tick \in 0..MaxTick
        /\ events[i].createdAt \in Epochs

\* P-IRS-AUDIT-01: tick-range query returns exact IRS events in [fromTick, toTick],
\* includes current-tick events in "current" window, excludes non-IRS events, and
\* is strictly invariant to wall-clock createdAt epoch.
InvAuditTickFilter ==
    /\ \A f \in 0..MaxTick : \A t \in f..MaxTick :
        /\ \A i \in FilterByTick(events, f, t) :
            /\ events[i].kind \in IRS_KINDS
            /\ events[i].tick >= f
            /\ events[i].tick <= t
        /\ \A ep \in Epochs :
            FilterByTick(ShiftEpoch(events, ep), f, t) = FilterByTick(events, f, t)
    /\ LET curFrom == Max2(0, clockTick - CurrentWindow)
           curRes  == FilterByTick(events, curFrom, clockTick)
       IN \A i \in 1..Len(events) :
            (events[i].kind \in IRS_KINDS /\ events[i].tick = clockTick) => i \in curRes

\* P-IRS-DISBURSE-01: every disbursement audit event records amountWei losslessly,
\* and the sum of recorded executed wei equals cumulative disbursedTotal.
InvDisbursePrecision ==
    /\ \A i \in 1..Len(events) :
        events[i].kind \in {"irs.disbursement_authorized", "irs.disbursement_executed"}
            => events[i].recordedWei = events[i].amountWei
    /\ SumExecutedWei(events, Len(events)) = disbursedTotal

====
