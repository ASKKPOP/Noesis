import Verification.AdaptiveBrainWeighting
import Verification.StrategyArbitration

namespace HabitualFailure
open StrategyArbitration

-- One operation key. The journal bit and habitual estimate persist together.
structure Attempt where
  admitted : Bool
  authorized : Bool
  sameScope : Bool
  full : Bool
  certain : Bool

def issue (a : Attempt) : Bool :=
  a.admitted && a.authorized && a.sameScope && a.full && a.certain

def observe (a : Attempt) (exactReceipt seen : Bool) (h : Nat) : Bool × Nat :=
  if issue a && exactReceipt && !seen then
    (true, AdaptiveBrainWeighting.toward h 0)
  else (seen, h)

-- P-HFAIL-01. Permission loss, stale scope and uncertain outcomes cannot teach.
theorem excluded (a : Attempt) (valid seen : Bool) (h : Nat)
    (bad : a.admitted = false ∨ a.authorized = false ∨ a.sameScope = false ∨
      a.full = false ∨ a.certain = false ∨ valid = false) :
    observe a valid seen h = (seen, h) := by
  rcases bad with b | b | b | b | b | b <;> simp [observe, issue, b]

theorem once (a : Attempt) (h : Nat) (later : Bool) (issued : issue a = true) :
    let first := observe a true false h
    observe a later first.1 first.2 = first := by
  simp [observe, issued]

theorem decrease (a : Attempt) (h : Nat) (positive : 0 < h) (issued : issue a = true) :
    (observe a true false h).2 < h := by
  simp [observe, issued, AdaptiveBrainWeighting.toward, Nat.ne_of_gt positive]
  <;> omega

-- An actual crossing is needed. A loss need not change the winner.
theorem switch (a : Attempt) (c : Context) (h d : Nat) (before after : Winner)
    (issued : issue a = true) (paired : matched c = true)
    (first : h > d) (crossed : h - (h + 9) / 10 < d) :
    choose c (some h) (some d) before = (.habitual, true) ∧
    choose c (some (observe a true false h).2) (some d) after = (.deliberate, true) := by
  have pos : 0 < h := by omega
  have lower : (observe a true false h).2 < d := by
    simp [observe, issued, AdaptiveBrainWeighting.toward, Nat.ne_of_gt pos]
    <;> omega
  simp [choose, paired, Nat.ne_of_gt first, first, Nat.ne_of_lt lower,
        Nat.not_lt_of_ge (Nat.le_of_lt lower)]

#print axioms excluded
#print axioms once
#print axioms decrease
#print axioms switch
end HabitualFailure
