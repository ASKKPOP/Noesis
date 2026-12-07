/-
A Type B's daily compute stipend is paid to the Grid's civic treasury (2026-12-04, D-MONEY-01:
no wei destroyed; operator decision D-MONEY-13). P-STIPEND-01, -02, -03.

  grid/src/typeb/stipend.ts   `planStipend`

Same branch order as the code: the amount moved is the stipend, or the whole balance when it
holds less; left at 0 the treasury is dormant; otherwise it is low-power exactly when what is
left is under `lp * stipend` (lp = 3 months × 30 days in the code), else active. Low-power is
entered only from active. Wei is a natural number. The stipend is positive (the code throws on
anything else). Nothing is bounded.
-/

namespace Stipend

inductive Status where
  | active
  | lowPower
  | dormant
  deriving DecidableEq

structure Plan where
  moved : Nat
  typeBAfter : Nat
  status : Status
  enteredLowPower : Bool

/-- `planStipend` with the low-power multiplier `lp` as a parameter. -/
def plan (balance : Nat) (st : Status) (stipend lp : Nat) : Plan :=
  let moved := min balance stipend
  let after := balance - moved
  if after = 0 then { moved, typeBAfter := 0, status := .dormant, enteredLowPower := false }
  else
    let low := decide (after < lp * stipend)
    { moved, typeBAfter := after, status := if low then .lowPower else .active,
      enteredLowPower := low && st == .active }

/-- P-STIPEND-01: what the Type B loses is exactly what the civic treasury gains. -/
theorem conserves (balance stipend lp : Nat) (st : Status) :
    (plan balance st stipend lp).typeBAfter + (plan balance st stipend lp).moved = balance := by
  by_cases h : balance - min balance stipend = 0 <;> simp [plan, h] <;> omega

/-- P-STIPEND-02: the stipend is moved in full when the balance covers it, else the whole balance. -/
theorem moved_eq (balance stipend lp : Nat) (st : Status) :
    (plan balance st stipend lp).moved = min balance stipend := by
  by_cases h : balance - min balance stipend = 0 <;> simp [plan, h]

/-- P-STIPEND-02: never more than the stipend. -/
theorem moved_le (balance stipend lp : Nat) (st : Status) :
    (plan balance st stipend lp).moved ≤ stipend := by
  rw [moved_eq]; exact Nat.min_le_right _ _

/-- P-STIPEND-03: dormant exactly when nothing is left. -/
theorem dormant_iff (balance stipend lp : Nat) (st : Status) :
    (plan balance st stipend lp).status = .dormant ↔ (plan balance st stipend lp).typeBAfter = 0 := by
  by_cases h : balance - min balance stipend = 0
  · simp [plan, h]
  · by_cases hl : balance - min balance stipend < lp * stipend <;> simp [plan, h, hl]

/-- P-STIPEND-03: low-power is announced only when crossing from active. -/
theorem entered_only_from_active (balance stipend lp : Nat) (st : Status) :
    (plan balance st stipend lp).enteredLowPower = true →
      st = .active ∧ (plan balance st stipend lp).status = .lowPower := by
  by_cases h : balance - min balance stipend = 0
  · simp [plan, h]
  · by_cases hl : balance - min balance stipend < lp * stipend <;> simp [plan, h, hl]

end Stipend

#print axioms Stipend.conserves
#print axioms Stipend.moved_eq
#print axioms Stipend.moved_le
#print axioms Stipend.dormant_iff
#print axioms Stipend.entered_only_from_active
