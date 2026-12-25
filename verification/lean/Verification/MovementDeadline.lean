import Verification.AdaptiveBrainWeighting
import Verification.StrategyArbitration

namespace MovementDeadline
open StrategyArbitration

-- P-MDEAD-01. Hard bounds, when present, are already in Grid lifetime ticks.
def valid (move : Bool) (issued travel : Nat) (hard : Option Nat) (due : Nat) : Prop :=
  move = true ∧ issued < due ∧ issued + travel ≤ due ∧
    ∀ limit, hard = some limit → due ≤ limit

theorem feasible (move : Bool) (issued travel limit due : Nat)
    (approved : valid move issued travel (some limit) due) :
    move = true ∧ issued < due ∧ travel ≤ due - issued ∧ due ≤ limit := by
  obtain ⟨hm, hf, ht, hb⟩ := approved
  exact ⟨hm, hf, by omega, hb limit rfl⟩

-- Only completed receipts are in scope. Verified capacity losses are
-- handled independently by HabitualFailure. A timeout has no exact receipt.
def missed (target : Option Nat) (executed : Nat) : Bool :=
  match target with
  | none => false
  | some due => decide (due < executed)

def observe (target : Option Nat) (issued executed : Nat) (verified seen : Bool)
    (h : Nat) : Bool × Nat :=
  if verified && issued ≤ executed && !seen then
    (true, AdaptiveBrainWeighting.toward h (if missed target executed then 0 else 10000))
  else (seen, h)

theorem excluded (target : Option Nat) (issued executed h : Nat) (verified seen : Bool)
    (bad : verified = false ∨ executed < issued ∨ seen = true) :
    observe target issued executed verified seen h = (seen, h) := by
  rcases bad with b | b | b
  · simp [observe, b]
  · simp [observe, Nat.not_le_of_lt b]
  · simp [observe, b]

theorem onTime (issued due h : Nat) (fresh : issued ≤ due) :
    observe (some due) issued due true false h =
      (true, AdaptiveBrainWeighting.toward h 10000) := by
  simp [observe, fresh, missed]

theorem once (target : Option Nat) (issued executed h later : Nat) (fresh : issued ≤ executed) :
    let first := observe target issued executed true false h
    observe target issued later true first.1 first.2 = first := by
  simp [observe, fresh]

theorem decrease (issued due executed h : Nat) (future : issued < due)
    (late : due < executed) (positive : 0 < h) :
    (observe (some due) issued executed true false h).2 < h := by
  have fresh : issued ≤ executed := by omega
  simp [observe, fresh, missed, late, AdaptiveBrainWeighting.toward, Nat.ne_of_gt positive]
  <;> omega

theorem switch (c : Context) (issued due executed h d : Nat) (before after : Winner)
    (future : issued < due) (late : due < executed) (paired : matched c = true)
    (first : h > d) (crossed : h - (h + 9) / 10 < d) :
    choose c (some h) (some d) before = (.habitual, true) ∧
    choose c (some (observe (some due) issued executed true false h).2) (some d) after =
      (.deliberate, true) := by
  have fresh : issued ≤ executed := by omega
  have lower : (observe (some due) issued executed true false h).2 < d := by
    simp [observe, fresh, missed, late, AdaptiveBrainWeighting.toward, Nat.ne_of_gt (show 0 < h by omega)]
    <;> omega
  simp [choose, paired, Nat.ne_of_gt first, first, Nat.ne_of_lt lower,
        Nat.not_lt_of_ge (Nat.le_of_lt lower)]

#print axioms feasible
#print axioms excluded
#print axioms onTime
#print axioms once
#print axioms decrease
#print axioms switch
end MovementDeadline
