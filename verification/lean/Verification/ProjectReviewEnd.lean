import Verification.ProjectReview

namespace ProjectReviewEnd

-- A UTC end date denotes the last millisecond of that calendar day.
def within (endDate : Option Nat) (time : Nat) : Bool :=
  (endDate.map (fun limit => decide (time ≤ limit))).getD true

def planDueReview (due : Option Nat) (active : Bool) (now : Nat) (endDate : Option Nat) :
    Option (Option Nat) := do
  if !within endDate now then none else
    let next ← ProjectReview.dueReview due active now
    return if within endDate next then some next else none

-- P-GEND-01
theorem accepted_in_window (due now endDate : Nat) (active : Bool) (next : Option Nat)
    (h : planDueReview (some due) active now (some endDate) = some next) :
    active = true ∧ due ≤ now ∧ now ≤ endDate := by
  by_cases hend : now ≤ endDate
  · by_cases hdue : active = true ∧ due ≤ now
    · exact ⟨hdue.1, hdue.2, hend⟩
    · simp [planDueReview, within, ProjectReview.dueReview, hend, hdue] at h
  · simp [planDueReview, within, hend] at h

-- P-GEND-02
theorem accepted_advances (due now : Nat) (endDate next : Option Nat) (active : Bool)
    (h : planDueReview (some due) active now endDate = some next) :
    ∃ future, ProjectReview.dueReview (some due) active now = some future ∧
      now < future ∧ future ≤ now + ProjectReview.week ∧
      next = (if within endDate future then some future else none) ∧
      planDueReview next active now endDate = none := by
  cases hp : ProjectReview.dueReview (some due) active now with
  | none =>
    simp only [planDueReview] at h
    split at h <;> simp_all
  | some future =>
    have ⟨lt, le, _, noRepeat⟩ := ProjectReview.first_future_week due now future active hp
    have eq : next = (if within endDate future then some future else none) := by
      simp only [planDueReview] at h
      split at h <;> simp_all
    refine ⟨future, rfl, lt, le, eq, ?_⟩
    rw [eq]
    by_cases hw : within endDate future = true
    · simp only [if_pos hw, planDueReview]
      split <;> simp [noRepeat]
    · simp only [if_neg hw, planDueReview]
      split <;> simp [ProjectReview.dueReview]

-- P-GEND-03
theorem legacy_cadence (due : Option Nat) (active : Bool) (now : Nat) :
    planDueReview due active now none = (ProjectReview.dueReview due active now).map some := by
  cases h : ProjectReview.dueReview due active now <;> simp [planDueReview, within, h]

def effectiveEndDate (current requested : Option Nat) (sameMode : Bool) : Option Nat :=
  requested.or (if sameMode then current else none)

-- P-GEND-03
theorem legacy_repeat_preserves_bound (current : Option Nat) :
    effectiveEndDate current none true = current := by
  simp [effectiveEndDate]

def legacyEnable (due endDate : Option Nat) (now : Nat) : Option Nat :=
  match endDate with
  | none => ProjectReview.changeSchedule due true now
  | some cutoff => if now ≤ cutoff then due else none

-- P-GEND-03
theorem legacy_retry_keeps_closed (cutoff now : Nat) :
    legacyEnable none (some cutoff) now = none := by
  simp [legacyEnable]

structure ScheduleVersion where
  revision : Option Nat
  nextRun : Option Nat
  lastRun : Option Nat

def changeWithRevision (state : ScheduleVersion) (expected : Option Nat)
    (fresh : Nat) (next : Option Nat) : ScheduleVersion :=
  if expected = state.revision then { state with revision := some fresh, nextRun := next }
  else state

def finishReview (state : ScheduleVersion) (now : Nat) : ScheduleVersion :=
  { state with nextRun := none, lastRun := some now }

-- P-GEND-04
theorem repeated_revision_has_no_effect (state : ScheduleVersion) (fresh now : Nat)
    (next replay : Option Nat) (changed : some fresh ≠ state.revision) :
    let afterRun := finishReview (changeWithRevision state state.revision fresh next) now
    changeWithRevision afterRun state.revision (fresh + 1) replay = afterRun := by
  simp [changeWithRevision, finishReview, Ne.symm changed]

#print axioms repeated_revision_has_no_effect
#print axioms legacy_retry_keeps_closed
#print axioms accepted_in_window
#print axioms accepted_advances
#print axioms legacy_cadence
#print axioms legacy_repeat_preserves_bound

end ProjectReviewEnd
