namespace PoliceUpkeepConcurrency

/-
  P-POLICE-07, P-POLICE-08, P-UPKEEPCONC-01

  Formal proofs for:
  1. P-POLICE-07: PoliceStore.fileCharges atomically transitions an investigation
     from `open` to `closed` before inserting a charge, so at most one charge is
     ever filed per investigation (no double jeopardy / jury-shopping).
  2. P-POLICE-08: PoliceStore.openInvestigation atomically transitions a complaint
     from `filed` to `investigating` before inserting an investigation, so at most
     one investigation is ever opened per complaint.
  3. P-UPKEEPCONC-01: onUpkeepTick's per-registry single-flight guard prevents
     overlapping tick callbacks from double-charging or double-decaying a due parcel.
-/

-- ── 1. P-POLICE-07: At most one charge per investigation ────────────────────

inductive InvStatus where
  | pending
  | open
  | closed
  | resolved
  deriving DecidableEq

structure InvState where
  status : InvStatus
  chargeCount : Nat
  deriving DecidableEq

def InvSafe (s : InvState) : Prop :=
  s.chargeCount ≤ 1 ∧ (s.status = InvStatus.open → s.chargeCount = 0)

/-- Atomic `fileCharges` transaction: claims `open` → `closed` first; rejects otherwise. -/
def stepFileCharge (s : InvState) : InvState × Bool :=
  match s.status with
  | InvStatus.open => ({ status := InvStatus.closed, chargeCount := s.chargeCount + 1 }, true)
  | _ => (s, false)

def runFileCharges : InvState → Nat → InvState
  | s, 0 => s
  | s, n + 1 => runFileCharges (stepFileCharge s).1 n

theorem stepFileCharge_preserves_safe (s : InvState) (h : InvSafe s) :
    InvSafe (stepFileCharge s).1 := by
  rcases h with ⟨hcnt, hopen⟩
  cases hs : s.status <;> simp [stepFileCharge, hs, InvSafe] at hopen ⊢
  · exact hcnt
  · exact hopen
  · exact hcnt
  · exact hcnt

theorem runFileCharges_preserves_safe (s : InvState) (n : Nat) (h : InvSafe s) :
    InvSafe (runFileCharges s n) := by
  induction n generalizing s with
  | zero => exact h
  | succ k ih => exact ih (stepFileCharge s).1 (stepFileCharge_preserves_safe s h)

-- P-POLICE-07 (headline): any number of concurrent/repeated fileCharges calls on an
-- open investigation produce at most one charge.
theorem at_most_one_charge_per_investigation (n : Nat) :
    (runFileCharges { status := InvStatus.open, chargeCount := 0 } n).chargeCount ≤ 1 := by
  have h0 : InvSafe { status := InvStatus.open, chargeCount := 0 } := by
    simp [InvSafe]
  exact (runFileCharges_preserves_safe _ n h0).1

-- P-POLICE-07 (post-claim rejection): once closed, fileCharges always returns false and leaves state unchanged.
theorem closed_investigation_rejects_charge (s : InvState) (hclosed : s.status = InvStatus.closed) :
    stepFileCharge s = (s, false) := by
  simp [stepFileCharge, hclosed]

-- ── 2. P-POLICE-08: At most one investigation per complaint ─────────────────

inductive ComplaintStatus where
  | filed
  | investigating
  | dismissed
  | charged
  deriving DecidableEq

structure ComplaintState where
  status : ComplaintStatus
  invCount : Nat
  deriving DecidableEq

def ComplaintSafe (s : ComplaintState) : Prop :=
  s.invCount ≤ 1 ∧ (s.status = ComplaintStatus.filed → s.invCount = 0)

/-- Atomic `openInvestigation` transaction: claims `filed` → `investigating` first; rejects otherwise. -/
def stepOpenInvestigation (s : ComplaintState) : ComplaintState × Bool :=
  match s.status with
  | ComplaintStatus.filed => ({ status := ComplaintStatus.investigating, invCount := s.invCount + 1 }, true)
  | _ => (s, false)

def runOpenInvestigations : ComplaintState → Nat → ComplaintState
  | s, 0 => s
  | s, n + 1 => runOpenInvestigations (stepOpenInvestigation s).1 n

theorem stepOpenInvestigation_preserves_safe (s : ComplaintState) (h : ComplaintSafe s) :
    ComplaintSafe (stepOpenInvestigation s).1 := by
  rcases h with ⟨hcnt, hfiled⟩
  cases hs : s.status <;> simp [stepOpenInvestigation, hs, ComplaintSafe] at hfiled ⊢
  · exact hfiled
  · exact hcnt
  · exact hcnt
  · exact hcnt

theorem runOpenInvestigations_preserves_safe (s : ComplaintState) (n : Nat) (h : ComplaintSafe s) :
    ComplaintSafe (runOpenInvestigations s n) := by
  induction n generalizing s with
  | zero => exact h
  | succ k ih => exact ih (stepOpenInvestigation s).1 (stepOpenInvestigation_preserves_safe s h)

-- P-POLICE-08 (headline): any number of concurrent/repeated openInvestigation calls on a
-- filed complaint produce at most one investigation.
theorem at_most_one_investigation_per_complaint (n : Nat) :
    (runOpenInvestigations { status := ComplaintStatus.filed, invCount := 0 } n).invCount ≤ 1 := by
  have h0 : ComplaintSafe { status := ComplaintStatus.filed, invCount := 0 } := by
    simp [ComplaintSafe]
  exact (runOpenInvestigations_preserves_safe _ n h0).1

-- P-POLICE-08 (post-claim rejection): once investigating, openInvestigation always rejects.
theorem investigating_complaint_rejects_duplicate (s : ComplaintState)
    (hinv : s.status = ComplaintStatus.investigating) :
    stepOpenInvestigation s = (s, false) := by
  simp [stepOpenInvestigation, hinv]

-- ── 3. P-UPKEEPCONC-01: Single-flight upkeep guard ─────────────────────────

structure UpkeepState where
  inFlight : Bool
  parcelDue : Bool
  charges : Nat
  decays : Nat
  deriving DecidableEq

inductive UpkeepEvent where
  | tickStart       -- tick arrives: if inFlight, skip; else if parcelDue, enter sweep
  | finishCharge    -- in-flight sweep completes funded charge and clears parcelDue + inFlight
  | finishDecay     -- in-flight sweep completes underfunded decay and clears parcelDue + inFlight
  deriving DecidableEq

def stepUpkeep (s : UpkeepState) (ev : UpkeepEvent) : UpkeepState :=
  match ev with
  | UpkeepEvent.tickStart =>
      if s.inFlight then s
      else if s.parcelDue then { s with inFlight := true }
      else s
  | UpkeepEvent.finishCharge =>
      if s.inFlight then
        { inFlight := false, parcelDue := false, charges := s.charges + 1, decays := s.decays }
      else s
  | UpkeepEvent.finishDecay =>
      if s.inFlight then
        { inFlight := false, parcelDue := false, charges := s.charges, decays := s.decays + 1 }
      else s

def runUpkeep (s : UpkeepState) : List UpkeepEvent → UpkeepState
  | [] => s
  | e :: es => runUpkeep (stepUpkeep s e) es

def UpkeepSafe (s : UpkeepState) : Prop :=
  s.charges + s.decays ≤ 1 ∧
  (s.parcelDue = true → s.charges + s.decays = 0) ∧
  (s.inFlight = true → s.parcelDue = true)

theorem stepUpkeep_preserves_safe (s : UpkeepState) (ev : UpkeepEvent) (h : UpkeepSafe s) :
    UpkeepSafe (stepUpkeep s ev) := by
  rcases h with ⟨hsum, hdue, hflight⟩
  cases ev with
  | tickStart =>
    unfold stepUpkeep
    by_cases hf : s.inFlight = true
    · simp [hf, UpkeepSafe, hsum, hdue, hflight]
    · by_cases hd : s.parcelDue = true
      · simp [hf, hd, UpkeepSafe, hsum, hdue]
      · simp [hf, hd, UpkeepSafe, hsum, hdue, hflight]
  | finishCharge =>
    unfold stepUpkeep
    by_cases hf : s.inFlight = true
    · have hd : s.parcelDue = true := hflight hf
      have hz : s.charges + s.decays = 0 := hdue hd
      simp [hf, UpkeepSafe]
      omega
    · simp only [hf, ↓reduceIte]
      exact ⟨hsum, hdue, hflight⟩
  | finishDecay =>
    unfold stepUpkeep
    by_cases hf : s.inFlight = true
    · have hd : s.parcelDue = true := hflight hf
      have hz : s.charges + s.decays = 0 := hdue hd
      simp [hf, UpkeepSafe]
      omega
    · simp only [hf, ↓reduceIte]
      exact ⟨hsum, hdue, hflight⟩

theorem runUpkeep_preserves_safe (s : UpkeepState) (evs : List UpkeepEvent) (h : UpkeepSafe s) :
    UpkeepSafe (runUpkeep s evs) := by
  induction evs generalizing s with
  | nil => exact h
  | cons e es ih => exact ih (stepUpkeep s e) (stepUpkeep_preserves_safe s e h)

-- P-UPKEEPCONC-01 (headline): for any interleaving of overlapping ticks and sweep completions
-- within a due period, the parcel is charged at most once, decayed at most once, and never both.
theorem single_flight_no_double_charge_or_decay (evs : List UpkeepEvent) :
    let s := runUpkeep { inFlight := false, parcelDue := true, charges := 0, decays := 0 } evs
    s.charges ≤ 1 ∧ s.decays ≤ 1 ∧ s.charges + s.decays ≤ 1 := by
  have h0 : UpkeepSafe { inFlight := false, parcelDue := true, charges := 0, decays := 0 } := by
    simp [UpkeepSafe]
  have h := (runUpkeep_preserves_safe _ evs h0).1
  omega

#print axioms at_most_one_charge_per_investigation
#print axioms closed_investigation_rejects_charge
#print axioms at_most_one_investigation_per_complaint
#print axioms investigating_complaint_rejects_duplicate
#print axioms single_flight_no_double_charge_or_decay

end PoliceUpkeepConcurrency
