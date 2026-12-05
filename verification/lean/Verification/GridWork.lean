/-
The work cycle of a Brain on a Grid (port piece P4 PR 6b, 2026-12-05). P-NOUSWORK-04.

  brain/src/noesis_brain/work_cycle.py   `run`, `forget_waits`
  brain-rs/server/src/work.rs            `Brain::work`, `Waits::forget`

A wait is the tick before which a Work is left alone. `count` says which count of the Grid's
clock the waits belong to: a restart moves it on, and a cycle writes only while it still holds
the count it started in. The property tests run the real code; these are statements about this
model. Cycles overlapping a restart at any moment is verification/tla/GridWork.tla. The step a
cycle picks and the version it writes on are `Verification/NousWork.lean`.
-/

namespace GridWork

/-- `_RETRY` ticks. -/
def retry : Nat := 120

/-- `Waits`: the count they belong to, and the ticks waited for. -/
structure Waits where
  count : Nat
  untils : List Nat

/-- A step that came to nothing, in a cycle that started on tick `at'` in count `mine`. -/
def failed (w : Waits) (mine at' : Nat) : Waits :=
  if mine = w.count then { w with untils := (at' + retry) :: w.untils } else w

/-- The Grid restarted. -/
def forget (w : Waits) : Waits := { count := w.count + 1, untils := [] }

/-- No wait reaches further than `retry` ticks past the Grid's tick. -/
def within (tick : Nat) (w : Waits) : Prop := ∀ u ∈ w.untils, u ≤ tick + retry

/-- P-NOUSWORK-04: after a restart no wait is left, whatever the new count's tick. -/
theorem forget_leaves_none (tick : Nat) (w : Waits) : within tick (forget w) := by
  intro u hu
  simp [forget] at hu

/-- P-NOUSWORK-04: a cycle that started before the restart writes nothing after it. -/
theorem an_old_cycle_writes_no_wait (w : Waits) (at' : Nat) : failed (forget w) w.count at' = forget w := by
  simp [failed, forget]

/-- P-NOUSWORK-04: a cycle of the present count, started no later than now, keeps every wait
within reach. -/
theorem a_present_cycle_keeps_them_within (tick at' mine : Nat) (w : Waits) (h : within tick w)
    (started : mine = w.count → at' ≤ tick) : within tick (failed w mine at') := by
  unfold failed
  by_cases hm : mine = w.count
  · simp only [hm, if_true]
    intro u hu
    cases List.mem_cons.mp hu with
    | inl e =>
      have := started hm
      omega
    | inr old => exact h u old
  · simpa [hm] using h

/-- P-NOUSWORK-04: time passing keeps them within reach. -/
theorem later_is_within (tick later : Nat) (w : Waits) (h : within tick w) (l : tick ≤ later) :
    within later w := by
  intro u hu
  have := h u hu
  omega

/-- A tick starts a cycle only when none runs. -/
def start (running : Nat) (due : Bool) : Nat :=
  if running = 0 ∧ due = true then running + 1 else running

/-- P-NOUSWORK-04: never two cycles. -/
theorem never_two (running : Nat) (due : Bool) (h : running ≤ 1) : start running due ≤ 1 := by
  unfold start
  split
  · omega
  · exact h

end GridWork

#print axioms GridWork.forget_leaves_none
#print axioms GridWork.an_old_cycle_writes_no_wait
#print axioms GridWork.a_present_cycle_keeps_them_within
#print axioms GridWork.later_is_within
#print axioms GridWork.never_two
