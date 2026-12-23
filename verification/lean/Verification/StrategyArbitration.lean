import Lean

namespace StrategyArbitration

-- Pair fields record equality of external inputs after eligibility checks.
structure Context where
  reserved : Bool
  positive : Nat
  sameGoal : Bool
  sameGoalFit : Bool
  sameUrgency : Bool
  sameQueueAge : Bool
  sameResourceCost : Bool
  singleKnownRaw : Bool
  sameValue : Bool
  samePrecision : Bool
  differentStrategies : Bool

def matched (c : Context) : Bool :=
  !c.reserved && c.positive == 2 && c.sameGoal && c.sameGoalFit &&
  c.sameUrgency && c.sameQueueAge && c.sameResourceCost &&
  c.singleKnownRaw && c.sameValue && c.samePrecision && c.differentStrategies

inductive Winner where
  | habitual
  | deliberate
  | noCandidate

-- The second coordinate records attribution to strategy reliability alone.
def choose (c : Context) (h d : Option Nat) (ordinary : Winner) : Winner × Bool :=
  match h, d with
  | some x, some y =>
    if matched c && x != y then
      (if x > y then .habitual else .deliberate, true)
    else (ordinary, false)
  | _, _ => (ordinary, false)

-- P-ARB-01. Either underlying ordinary ranking may change arbitrarily.
theorem reversal (c : Context) (before after : Winner) (h d h' d' : Nat)
    (paired : matched c = true) (first : h < d) (second : d' < h') :
    choose c (some h) (some d) before = (.deliberate, true) ∧
    choose c (some h') (some d') after = (.habitual, true) := by
  simp [choose, paired, Nat.ne_of_lt first, Nat.ne_of_gt second,
        Nat.not_lt_of_ge (Nat.le_of_lt first), second]

theorem fallback (c : Context) (h d : Option Nat) (ordinary : Winner)
    (excluded : matched c = false ∨ h = none ∨ d = none ∨ h = d) :
    choose c h d ordinary = (ordinary, false) := by
  rcases excluded with e | e | e | e
  · cases h <;> cases d <;> simp [choose, e]
  · simp [e, choose]
  · cases h <;> simp [e, choose]
  · subst h
    cases d <;> simp [choose]

theorem reserved_preserved (c : Context) (h d : Option Nat) (ordinary : Winner)
    (reserved : c.reserved = true) : choose c h d ordinary = (ordinary, false) := by
  apply fallback
  exact Or.inl (by simp [matched, reserved])

#print axioms reversal
#print axioms fallback
#print axioms reserved_preserved
end StrategyArbitration
