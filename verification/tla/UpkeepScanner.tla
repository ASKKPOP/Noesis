------------------------- MODULE UpkeepScanner -------------------------
(* Civic Parcel Upkeep, Decay Ladder & Reclamation state machine
   (Phase 59 HOUSE-2 / Phase 62.6-02 Ledger A / D-NH-03).
   grid/src/civic/upkeep-scanner.ts
   grid/src/civic/parcel-registry.ts
   grid/src/civic/founding-law.ts

   P-UPKEEP-01 (Polis Commons / exempt parcels):
     Polis Commons parcels (ownerDid = NULL) are skipped entirely: never
     charged, never decayed, never reclaimed, and never restamped.

   P-UPKEEP-02 (Clock-rewind / non-due restamping):
     When lastUpkeepTick > lifetime age (clock rewind / pruned chain), the
     scanner restamps lastUpkeepTick := age with no charge and no decay.
     When lastUpkeepTick <= age and age - lastUpkeepTick < UPKEEP_PERIOD_TICKS,
     the parcel is not due and nothing changes.

   P-UPKEEP-03 (Funded charge resets condition):
     When an owned due parcel is successfully charged to treasury, its
     condition resets to "maintained", missedPeriods resets to 0, and
     lastUpkeepTick advances to age.

   P-UPKEEP-04 (Deterministic decay ladder):
     On insufficient_balance at a due period boundary, missedPeriods
     increments and the condition ladder advances deterministically:
     maintained (0) -> worn (1) -> derelict (2) -> reclaimed (3 -> pool).

   P-UPKEEP-05 (DB-first reclaim ordering & transient DB fault isolation):
     At the reclaim threshold, persistReclaim runs before in-memory reclaim;
     if DB persistence fails, memory is untouched (no ghost ownership:
     memOwner = "none" <=> dbOwner = "none"). Transient non-affordability
     DB errors during chargeToTreasury skip the parcel without charging,
     decaying, or reclaiming. *)
EXTENDS Naturals, FiniteSets

CONSTANTS
    Parcels,          \* {"commons", "p1"}
    Period,           \* UPKEEP_PERIOD_TICKS (bounded to 2 for model checking)
    ReclaimThreshold, \* RECLAIM_GRACE_PERIODS.reclaim = 3
    MaxAge,           \* Maximum lifetime tick
    MaxSteps          \* Maximum transition steps

Conditions == {"maintained", "worn", "derelict"}
Owners == {"none", "alice"}
Outcomes == {
    "init", "tick", "rewind_clock", "commons_skip",
    "rewind_restamp", "not_due", "funded", "decay",
    "reclaim_ok", "reclaim_db_fail", "transient_db_err"
}

VARIABLES
    step,
    age,
    memOwner,         \* [Parcels -> Owners]
    dbOwner,          \* [Parcels -> Owners]
    memCond,          \* [Parcels -> Conditions]
    memMissed,        \* [Parcels -> 0..(ReclaimThreshold - 1)]
    memStamp,         \* [Parcels -> 0..MaxAge]
    charges,          \* [Parcels -> 0..MaxSteps]
    decays,           \* [Parcels -> 0..MaxSteps]
    reclaims,         \* [Parcels -> 0..MaxSteps]
    lastOutcome,      \* Outcomes
    lastParcel,       \* Parcels
    lastDeltaCharge,  \* 0..1
    lastDeltaDecay,   \* 0..1
    lastDeltaReclaim  \* 0..1

vars == <<step, age, memOwner, dbOwner, memCond, memMissed, memStamp,
          charges, decays, reclaims, lastOutcome, lastParcel,
          lastDeltaCharge, lastDeltaDecay, lastDeltaReclaim>>

Init ==
    /\ step = 0
    /\ age = 0
    /\ memOwner = [p \in Parcels |-> IF p = "commons" THEN "none" ELSE "alice"]
    /\ dbOwner  = [p \in Parcels |-> IF p = "commons" THEN "none" ELSE "alice"]
    /\ memCond  = [p \in Parcels |-> "maintained"]
    /\ memMissed = [p \in Parcels |-> 0]
    /\ memStamp = [p \in Parcels |-> 0]
    /\ charges  = [p \in Parcels |-> 0]
    /\ decays   = [p \in Parcels |-> 0]
    /\ reclaims = [p \in Parcels |-> 0]
    /\ lastOutcome = "init"
    /\ lastParcel = "commons"
    /\ lastDeltaCharge = 0
    /\ lastDeltaDecay = 0
    /\ lastDeltaReclaim = 0

\* Advance lifetime clock by 1 tick (not-due) or a full Period (due).
AdvanceClock ==
    /\ step < MaxSteps
    /\ \E delta \in {1, Period} :
        /\ age + delta <= MaxAge
        /\ age' = age + delta
    /\ step' = step + 1
    /\ lastOutcome' = "tick"
    /\ lastParcel' = "commons"
    /\ lastDeltaCharge' = 0
    /\ lastDeltaDecay' = 0
    /\ lastDeltaReclaim' = 0
    /\ UNCHANGED <<memOwner, dbOwner, memCond, memMissed, memStamp,
                   charges, decays, reclaims>>

\* Lifetime clock rewinds (unclean stop / pruned chain / restored backup).
ClockRewind ==
    /\ step < MaxSteps
    /\ age > 0
    /\ age' = age - 1
    /\ step' = step + 1
    /\ lastOutcome' = "rewind_clock"
    /\ lastParcel' = "commons"
    /\ lastDeltaCharge' = 0
    /\ lastDeltaDecay' = 0
    /\ lastDeltaReclaim' = 0
    /\ UNCHANGED <<memOwner, dbOwner, memCond, memMissed, memStamp,
                   charges, decays, reclaims>>

\* P-UPKEEP-01: Polis Commons (ownerDid = NULL) is skipped entirely.
SweepCommons(p) ==
    /\ step < MaxSteps
    /\ memOwner[p] = "none"
    /\ step' = step + 1
    /\ lastOutcome' = "commons_skip"
    /\ lastParcel' = p
    /\ lastDeltaCharge' = 0
    /\ lastDeltaDecay' = 0
    /\ lastDeltaReclaim' = 0
    /\ UNCHANGED <<age, memOwner, dbOwner, memCond, memMissed, memStamp,
                   charges, decays, reclaims>>

\* P-UPKEEP-02 (rewind): lastUpkeepTick > age -> restamp to age, no charge, no decay.
SweepClockRewind(p) ==
    /\ step < MaxSteps
    /\ memOwner[p] # "none"
    /\ memStamp[p] > age
    /\ memStamp' = [memStamp EXCEPT ![p] = age]
    /\ step' = step + 1
    /\ lastOutcome' = "rewind_restamp"
    /\ lastParcel' = p
    /\ lastDeltaCharge' = 0
    /\ lastDeltaDecay' = 0
    /\ lastDeltaReclaim' = 0
    /\ UNCHANGED <<age, memOwner, dbOwner, memCond, memMissed,
                   charges, decays, reclaims>>

\* P-UPKEEP-02 (not due): lastUpkeepTick <= age /\ age - lastUpkeepTick < Period -> no-op.
SweepNotDue(p) ==
    /\ step < MaxSteps
    /\ memOwner[p] # "none"
    /\ memStamp[p] <= age
    /\ age - memStamp[p] < Period
    /\ step' = step + 1
    /\ lastOutcome' = "not_due"
    /\ lastParcel' = p
    /\ lastDeltaCharge' = 0
    /\ lastDeltaDecay' = 0
    /\ lastDeltaReclaim' = 0
    /\ UNCHANGED <<age, memOwner, dbOwner, memCond, memMissed, memStamp,
                   charges, decays, reclaims>>

\* P-UPKEEP-03: Owned & due, chargeToTreasury succeeds -> reset to maintained, missed = 0.
SweepFunded(p) ==
    /\ step < MaxSteps
    /\ memOwner[p] # "none"
    /\ memStamp[p] <= age
    /\ age - memStamp[p] >= Period
    /\ memCond'   = [memCond   EXCEPT ![p] = "maintained"]
    /\ memMissed' = [memMissed EXCEPT ![p] = 0]
    /\ memStamp'  = [memStamp  EXCEPT ![p] = age]
    /\ charges'   = [charges   EXCEPT ![p] = @ + 1]
    /\ step' = step + 1
    /\ lastOutcome' = "funded"
    /\ lastParcel' = p
    /\ lastDeltaCharge' = 1
    /\ lastDeltaDecay' = 0
    /\ lastDeltaReclaim' = 0
    /\ UNCHANGED <<age, memOwner, dbOwner, decays, reclaims>>

\* P-UPKEEP-04: Owned & due, insufficient_balance, below reclaim threshold -> worn / derelict.
SweepInsufficientDecay(p) ==
    /\ step < MaxSteps
    /\ memOwner[p] # "none"
    /\ memStamp[p] <= age
    /\ age - memStamp[p] >= Period
    /\ memMissed[p] + 1 < ReclaimThreshold
    /\ LET nextMissed == memMissed[p] + 1
           nextCond == IF nextMissed = 1 THEN "worn" ELSE "derelict"
       IN /\ memMissed' = [memMissed EXCEPT ![p] = nextMissed]
          /\ memCond'   = [memCond   EXCEPT ![p] = nextCond]
          /\ memStamp'  = [memStamp  EXCEPT ![p] = age]
          /\ decays'    = [decays    EXCEPT ![p] = @ + 1]
    /\ step' = step + 1
    /\ lastOutcome' = "decay"
    /\ lastParcel' = p
    /\ lastDeltaCharge' = 0
    /\ lastDeltaDecay' = 1
    /\ lastDeltaReclaim' = 0
    /\ UNCHANGED <<age, memOwner, dbOwner, charges, reclaims>>

\* P-UPKEEP-04 & P-UPKEEP-05: Owned & due, insufficient_balance at reclaim threshold,
\* DB-first persistReclaim succeeds -> DB and memory both transition to pool (owner = "none").
SweepInsufficientReclaimOk(p) ==
    /\ step < MaxSteps
    /\ memOwner[p] # "none"
    /\ memStamp[p] <= age
    /\ age - memStamp[p] >= Period
    /\ memMissed[p] + 1 >= ReclaimThreshold
    /\ dbOwner'   = [dbOwner   EXCEPT ![p] = "none"]
    /\ memOwner'  = [memOwner  EXCEPT ![p] = "none"]
    /\ memCond'   = [memCond   EXCEPT ![p] = "maintained"]
    /\ memMissed' = [memMissed EXCEPT ![p] = 0]
    /\ memStamp'  = [memStamp  EXCEPT ![p] = 0]
    /\ reclaims'  = [reclaims  EXCEPT ![p] = @ + 1]
    /\ step' = step + 1
    /\ lastOutcome' = "reclaim_ok"
    /\ lastParcel' = p
    /\ lastDeltaCharge' = 0
    /\ lastDeltaDecay' = 0
    /\ lastDeltaReclaim' = 1
    /\ UNCHANGED <<age, charges, decays>>

\* P-UPKEEP-05 (DB-first reclaim failure): persistReclaim throws -> memory untouched, no ghost ownership.
SweepInsufficientReclaimDbFail(p) ==
    /\ step < MaxSteps
    /\ memOwner[p] # "none"
    /\ memStamp[p] <= age
    /\ age - memStamp[p] >= Period
    /\ memMissed[p] + 1 >= ReclaimThreshold
    /\ step' = step + 1
    /\ lastOutcome' = "reclaim_db_fail"
    /\ lastParcel' = p
    /\ lastDeltaCharge' = 0
    /\ lastDeltaDecay' = 0
    /\ lastDeltaReclaim' = 0
    /\ UNCHANGED <<age, memOwner, dbOwner, memCond, memMissed, memStamp,
                   charges, decays, reclaims>>

\* P-UPKEEP-05 (transient DB error): non-affordability error in chargeToTreasury -> skip, no decay.
SweepTransientDbError(p) ==
    /\ step < MaxSteps
    /\ memOwner[p] # "none"
    /\ memStamp[p] <= age
    /\ age - memStamp[p] >= Period
    /\ step' = step + 1
    /\ lastOutcome' = "transient_db_err"
    /\ lastParcel' = p
    /\ lastDeltaCharge' = 0
    /\ lastDeltaDecay' = 0
    /\ lastDeltaReclaim' = 0
    /\ UNCHANGED <<age, memOwner, dbOwner, memCond, memMissed, memStamp,
                   charges, decays, reclaims>>

\* Terminal stuttering step so TLC completes without -deadlock.
Done ==
    /\ step = MaxSteps
    /\ UNCHANGED vars

Next ==
    \/ AdvanceClock
    \/ ClockRewind
    \/ \E p \in Parcels :
        \/ SweepCommons(p)
        \/ SweepClockRewind(p)
        \/ SweepNotDue(p)
        \/ SweepFunded(p)
        \/ SweepInsufficientDecay(p)
        \/ SweepInsufficientReclaimOk(p)
        \/ SweepInsufficientReclaimDbFail(p)
        \/ SweepTransientDbError(p)
    \/ Done

Spec == Init /\ [][Next]_vars

TypeOK ==
    /\ step \in 0..MaxSteps
    /\ age \in 0..MaxAge
    /\ memOwner \in [Parcels -> Owners]
    /\ dbOwner  \in [Parcels -> Owners]
    /\ memCond  \in [Parcels -> Conditions]
    /\ memMissed \in [Parcels -> 0..(ReclaimThreshold - 1)]
    /\ memStamp \in [Parcels -> 0..MaxAge]
    /\ charges  \in [Parcels -> 0..MaxSteps]
    /\ decays   \in [Parcels -> 0..MaxSteps]
    /\ reclaims \in [Parcels -> 0..MaxSteps]
    /\ lastOutcome \in Outcomes
    /\ lastParcel \in Parcels
    /\ lastDeltaCharge \in 0..1
    /\ lastDeltaDecay \in 0..1
    /\ lastDeltaReclaim \in 0..1

\* P-UPKEEP-01: Polis Commons parcels are never charged, decayed, or reclaimed.
CommonsExempt ==
    /\ memOwner["commons"] = "none"
    /\ dbOwner["commons"] = "none"
    /\ memCond["commons"] = "maintained"
    /\ memMissed["commons"] = 0
    /\ memStamp["commons"] = 0
    /\ charges["commons"] = 0
    /\ decays["commons"] = 0
    /\ reclaims["commons"] = 0

\* P-UPKEEP-02: Clock-rewind restamping and non-due sweeps never charge, decay, or reclaim.
RewindAndNotDueSafe ==
    /\ (lastOutcome \in {"rewind_restamp", "not_due"} =>
        /\ lastDeltaCharge = 0
        /\ lastDeltaDecay = 0
        /\ lastDeltaReclaim = 0)
    /\ (lastOutcome = "rewind_restamp" => memStamp[lastParcel] = age)

\* P-UPKEEP-03: Funded charge resets condition to maintained and missedPeriods to 0.
FundedResetsCondition ==
    lastOutcome = "funded" =>
        /\ memCond[lastParcel] = "maintained"
        /\ memMissed[lastParcel] = 0
        /\ memStamp[lastParcel] = age
        /\ lastDeltaCharge = 1
        /\ lastDeltaDecay = 0

\* P-UPKEEP-04: Condition ladder matches missedPeriods deterministically.
DecayLadderConsistent ==
    /\ \A p \in Parcels :
        /\ (memOwner[p] = "none" => memCond[p] = "maintained" /\ memMissed[p] = 0)
        /\ (memOwner[p] # "none" =>
            /\ (memMissed[p] = 0 <=> memCond[p] = "maintained")
            /\ (memMissed[p] = 1 <=> memCond[p] = "worn")
            /\ (memMissed[p] = 2 <=> memCond[p] = "derelict"))
    /\ (lastOutcome = "decay" => lastDeltaDecay = 1 /\ lastDeltaCharge = 0)
    /\ (lastOutcome = "reclaim_ok" =>
        /\ memOwner[lastParcel] = "none"
        /\ dbOwner[lastParcel] = "none"
        /\ lastDeltaReclaim = 1)

\* P-UPKEEP-05: DB-first reclaim prevents ghost ownership; transient DB faults never decay.
DbFirstAndTransientErrorSafe ==
    /\ \A p \in Parcels : (memOwner[p] = "none") <=> (dbOwner[p] = "none")
    /\ (lastOutcome = "reclaim_db_fail" =>
        /\ memOwner[lastParcel] # "none"
        /\ dbOwner[lastParcel] # "none"
        /\ memCond[lastParcel] = "derelict"
        /\ memMissed[lastParcel] = ReclaimThreshold - 1
        /\ lastDeltaReclaim = 0)
    /\ (lastOutcome = "transient_db_err" =>
        /\ lastDeltaCharge = 0
        /\ lastDeltaDecay = 0
        /\ lastDeltaReclaim = 0)
=============================================================================
