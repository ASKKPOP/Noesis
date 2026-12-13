/-
Civic Parcel Upkeep, Decay Ladder & Reclamation state machine
(Phase 59 HOUSE-2 / Phase 62.6-02 Ledger A / D-NH-03).
P-UPKEEP-01, P-UPKEEP-02, P-UPKEEP-03, P-UPKEEP-04, P-UPKEEP-05.

  grid/src/civic/upkeep-scanner.ts
  grid/src/civic/parcel-registry.ts
  grid/src/civic/founding-law.ts
-/

namespace UpkeepScanner

def UPKEEP_PERIOD_TICKS : Nat := 10080
def RECLAIM_THRESHOLD : Nat := 3

inductive Condition where
  | maintained
  | worn
  | derelict
  deriving DecidableEq, Repr

structure ParcelState where
  owner : Option Nat
  dbOwner : Option Nat
  condition : Condition
  missedPeriods : Nat
  lastUpkeepTick : Option Nat
  deriving DecidableEq, Repr

inductive ChargeOutcome where
  | funded
  | insufficientBalance
  | transientDbError
  deriving DecidableEq, Repr

inductive ReclaimPersistOutcome where
  | ok
  | dbFailed
  deriving DecidableEq, Repr

structure StepResult where
  parcel : ParcelState
  charged : Bool
  decayed : Bool
  reclaimed : Bool
  restamped : Bool
  deriving DecidableEq, Repr

def isStampAhead (p : ParcelState) (age : Nat) : Bool :=
  match p.lastUpkeepTick with
  | none => false
  | some last => decide (age < last)

def periodDue (p : ParcelState) (age : Nat) : Bool :=
  match p.lastUpkeepTick with
  | none => true
  | some last => decide (last + UPKEEP_PERIOD_TICKS ≤ age)

def ladderCondition (missed : Nat) : Condition :=
  if missed = 0 then .maintained
  else if missed = 1 then .worn
  else .derelict

def decayOrReclaim (p : ParcelState) (age : Nat) (reclaimDb : ReclaimPersistOutcome) : StepResult :=
  if p.missedPeriods + 1 ≥ RECLAIM_THRESHOLD then
    match reclaimDb with
    | .dbFailed =>
        { parcel := p, charged := false, decayed := false, reclaimed := false, restamped := false }
    | .ok =>
        { parcel := { p with
            owner := none,
            dbOwner := none,
            condition := .maintained,
            missedPeriods := 0,
            lastUpkeepTick := none },
          charged := false, decayed := false, reclaimed := true, restamped := false }
  else
    let nextMissed := p.missedPeriods + 1
    { parcel := { p with
        condition := ladderCondition nextMissed,
        missedPeriods := nextMissed,
        lastUpkeepTick := some age },
      charged := false, decayed := true, reclaimed := false, restamped := false }

/-- Exact pure model of one parcel's evaluation in `onUpkeepTick` (`grid/src/civic/upkeep-scanner.ts`). -/
def stepUpkeep (p : ParcelState) (age : Nat) (due : Nat)
    (charge : ChargeOutcome) (reclaimDb : ReclaimPersistOutcome) : StepResult :=
  if p.owner.isNone then
    { parcel := p, charged := false, decayed := false, reclaimed := false, restamped := false }
  else if isStampAhead p age then
    { parcel := { p with lastUpkeepTick := some age },
      charged := false, decayed := false, reclaimed := false, restamped := true }
  else if !periodDue p age then
    { parcel := p, charged := false, decayed := false, reclaimed := false, restamped := false }
  else if due > 0 then
    match charge with
    | .funded =>
        { parcel := { p with
            condition := .maintained,
            missedPeriods := 0,
            lastUpkeepTick := some age },
          charged := true, decayed := false, reclaimed := false, restamped := false }
    | .transientDbError =>
        { parcel := p, charged := false, decayed := false, reclaimed := false, restamped := false }
    | .insufficientBalance =>
        decayOrReclaim p age reclaimDb
  else
    decayOrReclaim p age reclaimDb

/-- P-UPKEEP-01: Polis Commons (owner = none) are never charged, decayed, reclaimed, or restamped. -/
theorem commons_exempt (p : ParcelState) (age due : Nat)
    (charge : ChargeOutcome) (reclaimDb : ReclaimPersistOutcome)
    (hCommons : p.owner = none) :
    stepUpkeep p age due charge reclaimDb =
      { parcel := p, charged := false, decayed := false, reclaimed := false, restamped := false } := by
  simp [stepUpkeep, hCommons]

/-- P-UPKEEP-02 (rewind): When lastUpkeepTick > age, the scanner restamps to age with no charge or decay. -/
theorem clock_rewind_restamps_safely (p : ParcelState) (o last age due : Nat)
    (charge : ChargeOutcome) (reclaimDb : ReclaimPersistOutcome)
    (hOwned : p.owner = some o)
    (hStamp : p.lastUpkeepTick = some last)
    (hAhead : age < last) :
    stepUpkeep p age due charge reclaimDb =
      { parcel := { p with lastUpkeepTick := some age },
        charged := false, decayed := false, reclaimed := false, restamped := true } := by
  simp [stepUpkeep, isStampAhead, hOwned, hStamp, hAhead]

/-- P-UPKEEP-02 (not due): When last <= age < last + UPKEEP_PERIOD_TICKS, nothing changes. -/
theorem not_due_is_noop (p : ParcelState) (o last age due : Nat)
    (charge : ChargeOutcome) (reclaimDb : ReclaimPersistOutcome)
    (hOwned : p.owner = some o)
    (hStamp : p.lastUpkeepTick = some last)
    (hGe : last ≤ age)
    (hNotDue : age < last + UPKEEP_PERIOD_TICKS) :
    stepUpkeep p age due charge reclaimDb =
      { parcel := p, charged := false, decayed := false, reclaimed := false, restamped := false } := by
  have hNotAhead : ¬ (age < last) := Nat.not_lt.mpr hGe
  have hNotLe : ¬ (last + UPKEEP_PERIOD_TICKS ≤ age) := Nat.not_le.mpr hNotDue
  simp [stepUpkeep, isStampAhead, periodDue, hOwned, hStamp, hNotAhead, hNotLe]

/-- P-UPKEEP-03: A funded charge on an owned, due parcel resets condition to maintained and missedPeriods to 0. -/
theorem funded_resets_condition (p : ParcelState) (o age due : Nat)
    (reclaimDb : ReclaimPersistOutcome)
    (hOwned : p.owner = some o)
    (hNotAhead : isStampAhead p age = false)
    (hDue : periodDue p age = true)
    (hDuePos : due > 0) :
    stepUpkeep p age due .funded reclaimDb =
      { parcel := { p with
          condition := .maintained,
          missedPeriods := 0,
          lastUpkeepTick := some age },
        charged := true, decayed := false, reclaimed := false, restamped := false } := by
  simp [stepUpkeep, hOwned, hNotAhead, hDue, hDuePos]

/-- P-UPKEEP-04 (step 0 -> 1): First insufficient period moves maintained -> worn. -/
theorem decay_first_miss_worn (p : ParcelState) (o age due : Nat)
    (reclaimDb : ReclaimPersistOutcome)
    (hOwned : p.owner = some o)
    (hNotAhead : isStampAhead p age = false)
    (hDue : periodDue p age = true)
    (hMissed : p.missedPeriods = 0) :
    stepUpkeep p age due .insufficientBalance reclaimDb =
      { parcel := { p with
          condition := .worn,
          missedPeriods := 1,
          lastUpkeepTick := some age },
        charged := false, decayed := true, reclaimed := false, restamped := false } := by
  by_cases hPos : due > 0
  · simp [stepUpkeep, decayOrReclaim, ladderCondition, RECLAIM_THRESHOLD,
          hOwned, hNotAhead, hDue, hMissed, hPos]
  · simp [stepUpkeep, decayOrReclaim, ladderCondition, RECLAIM_THRESHOLD,
          hOwned, hNotAhead, hDue, hMissed, hPos]

/-- P-UPKEEP-04 (step 1 -> 2): Second insufficient period moves worn -> derelict. -/
theorem decay_second_miss_derelict (p : ParcelState) (o age due : Nat)
    (reclaimDb : ReclaimPersistOutcome)
    (hOwned : p.owner = some o)
    (hNotAhead : isStampAhead p age = false)
    (hDue : periodDue p age = true)
    (hMissed : p.missedPeriods = 1) :
    stepUpkeep p age due .insufficientBalance reclaimDb =
      { parcel := { p with
          condition := .derelict,
          missedPeriods := 2,
          lastUpkeepTick := some age },
        charged := false, decayed := true, reclaimed := false, restamped := false } := by
  by_cases hPos : due > 0
  · simp [stepUpkeep, decayOrReclaim, ladderCondition, RECLAIM_THRESHOLD,
          hOwned, hNotAhead, hDue, hMissed, hPos]
  · simp [stepUpkeep, decayOrReclaim, ladderCondition, RECLAIM_THRESHOLD,
          hOwned, hNotAhead, hDue, hMissed, hPos]

/-- P-UPKEEP-04 (step 2 -> reclaim): Third insufficient period with DB ok reclaims to pool. -/
theorem decay_third_miss_reclaims (p : ParcelState) (o age due : Nat)
    (hOwned : p.owner = some o)
    (hNotAhead : isStampAhead p age = false)
    (hDue : periodDue p age = true)
    (hMissed : p.missedPeriods = 2) :
    stepUpkeep p age due .insufficientBalance .ok =
      { parcel := { p with
          owner := none,
          dbOwner := none,
          condition := .maintained,
          missedPeriods := 0,
          lastUpkeepTick := none },
        charged := false, decayed := false, reclaimed := true, restamped := false } := by
  by_cases hPos : due > 0
  · simp [stepUpkeep, decayOrReclaim, RECLAIM_THRESHOLD,
          hOwned, hNotAhead, hDue, hMissed, hPos]
  · simp [stepUpkeep, decayOrReclaim, RECLAIM_THRESHOLD,
          hOwned, hNotAhead, hDue, hMissed, hPos]

private theorem decayOrReclaim_preserves_sync (p : ParcelState) (age : Nat)
    (reclaimDb : ReclaimPersistOutcome)
    (hSync : p.owner.isNone = p.dbOwner.isNone) :
    (decayOrReclaim p age reclaimDb).parcel.owner.isNone =
    (decayOrReclaim p age reclaimDb).parcel.dbOwner.isNone := by
  unfold decayOrReclaim
  by_cases hThresh : p.missedPeriods + 1 ≥ RECLAIM_THRESHOLD
  · simp only [hThresh, ↓reduceIte]
    cases reclaimDb <;> simp [hSync]
  · simp only [hThresh, ↓reduceIte]
    exact hSync

/-- P-UPKEEP-05 (DB-first invariant): Memory and DB ownership presence stay synchronized across every step. -/
theorem db_first_no_ghost_ownership (p : ParcelState) (age due : Nat)
    (charge : ChargeOutcome) (reclaimDb : ReclaimPersistOutcome)
    (hSync : p.owner.isNone = p.dbOwner.isNone) :
    (stepUpkeep p age due charge reclaimDb).parcel.owner.isNone =
    (stepUpkeep p age due charge reclaimDb).parcel.dbOwner.isNone := by
  unfold stepUpkeep
  by_cases hCommons : p.owner.isNone = true
  · simp [hCommons, ← hSync]
  · simp only [hCommons, Bool.false_eq_true, ↓reduceIte]
    by_cases hAhead : isStampAhead p age = true
    · simp only [hAhead, ↓reduceIte]; exact hSync
    · simp only [hAhead, Bool.false_eq_true, ↓reduceIte]
      by_cases hNotDue : (!periodDue p age) = true
      · simp only [hNotDue, ↓reduceIte]; exact hSync
      · simp only [hNotDue, Bool.false_eq_true, ↓reduceIte]
        by_cases hDue : due > 0
        · simp only [hDue, ↓reduceIte]
          cases charge with
          | funded => exact hSync
          | transientDbError => exact hSync
          | insufficientBalance => exact decayOrReclaim_preserves_sync p age reclaimDb hSync
        · simp only [hDue, ↓reduceIte]
          exact decayOrReclaim_preserves_sync p age reclaimDb hSync

/-- P-UPKEEP-05 (DB-first failure): If persistReclaim fails, parcel state is untouched (no ghost ownership). -/
theorem reclaim_db_fail_preserves_state (p : ParcelState) (o age due : Nat)
    (hOwned : p.owner = some o)
    (hNotAhead : isStampAhead p age = false)
    (hDue : periodDue p age = true)
    (hMissed : p.missedPeriods + 1 ≥ RECLAIM_THRESHOLD) :
    stepUpkeep p age due .insufficientBalance .dbFailed =
      { parcel := p, charged := false, decayed := false, reclaimed := false, restamped := false } := by
  by_cases hPos : due > 0
  · simp [stepUpkeep, decayOrReclaim, hOwned, hNotAhead, hDue, hMissed, hPos]
  · simp [stepUpkeep, decayOrReclaim, hOwned, hNotAhead, hDue, hMissed, hPos]

/-- P-UPKEEP-05 (transient DB error): Non-affordability DB errors during charge never decay or reclaim. -/
theorem transient_db_error_never_decays (p : ParcelState) (o age due : Nat)
    (reclaimDb : ReclaimPersistOutcome)
    (hOwned : p.owner = some o)
    (hNotAhead : isStampAhead p age = false)
    (hDue : periodDue p age = true)
    (hDuePos : due > 0) :
    stepUpkeep p age due .transientDbError reclaimDb =
      { parcel := p, charged := false, decayed := false, reclaimed := false, restamped := false } := by
  simp [stepUpkeep, hOwned, hNotAhead, hDue, hDuePos]

#print axioms commons_exempt
#print axioms clock_rewind_restamps_safely
#print axioms not_due_is_noop
#print axioms funded_resets_condition
#print axioms decay_first_miss_worn
#print axioms decay_second_miss_derelict
#print axioms decay_third_miss_reclaims
#print axioms db_first_no_ghost_ownership
#print axioms reclaim_db_fail_preserves_state
#print axioms transient_db_error_never_decays

end UpkeepScanner
