namespace SkillConfidence

structure Counts where
  successes : Nat
  failures : Nat

def score (c : Counts) : Option Nat :=
  if c.successes + c.failures = 0 then none
  else some (100 * (c.successes + 1) / (c.successes + c.failures + 2))

def revise (_ : Counts) : Counts := ⟨0, 0⟩

-- P-SKCONF-01
theorem absentIff (c : Counts) : score c = none ↔ c.successes = 0 ∧ c.failures = 0 := by
  simp [score]

theorem resetScore (c : Counts) : score (revise c) = none := by
  rfl

theorem floorBounds (c : Counts) (h : c.successes + c.failures > 0) :
    ∃ n, score c = some n ∧ n < 100 ∧
    n * (c.successes + c.failures + 2) ≤ 100 * (c.successes + 1) ∧
    100 * (c.successes + 1) < (n + 1) * (c.successes + c.failures + 2) := by
  unfold score
  rw [if_neg (Nat.ne_of_gt h)]
  refine ⟨_, rfl, ?_, Nat.div_mul_le_self _ _, ?_⟩
  · exact (Nat.div_lt_iff_lt_mul (by omega)).2 (by omega)
  · exact (Nat.div_lt_iff_lt_mul (by omega)).1 (Nat.lt_succ_self _)

#print axioms absentIff
#print axioms resetScore
#print axioms floorBounds
end SkillConfidence
