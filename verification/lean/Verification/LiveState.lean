/-
What the Live State screen says about feelings and goals (owner 2026-12-04). P-LIVESTATE-01.

  apps/nous-mac/Sources/NousMac/LiveStateText.swift   `feeling`, `focus`, `goalNote`

Levels are hundredths (0..100), so 20 is the Brain's 0.20 (`current_mood`) and 10 its priority floor
(`DEFAULT_PRIORITY_FLOOR`). The generated-input XCTest runs the real Swift code; these are statements
about this model.
-/

namespace LiveState

/-- "Right now": the strongest emotion when it is at 20 or more, else calm (none). -/
def rightNow (strongest : Nat) (name : String) : Option String :=
  if 20 ≤ strongest then some name else none

/-- P-LIVESTATE-01: a felt emotion is named exactly when it reaches the Brain's threshold. -/
theorem named_iff_felt (l : Nat) (n : String) : (rightNow l n).isSome ↔ 20 ≤ l := by
  unfold rightNow; split <;> simp_all

/-- `focus`: the index of the first highest priority above the floor (10), if any. -/
def focus : List Nat → Option Nat
  | ps =>
    (ps.enum.filter (fun x => 10 < x.2)).foldl
      (fun best x => match best with
        | none => some x.1
        | some b => if (ps.getD b 0) < x.2 then some x.1 else some b) none

/-- P-LIVESTATE-01: when every goal rests at or below the floor there is no focus. -/
theorem no_focus_when_all_rest (ps : List Nat) (h : ∀ p ∈ ps, p ≤ 10) : focus ps = none := by
  unfold focus
  have : (ps.enum.filter (fun x => 10 < x.2)) = [] := by
    apply List.filter_eq_nil_iff.mpr
    intro x hx
    have := h x.2 (List.snd_mem_of_mem_enum hx)
    simp; omega
  simp [this]

/-- `goalNote` at the floor: resting, whatever else. -/
def note (p : Nat) (isTop : Bool) : Option String :=
  if p ≤ 10 then some "resting" else if isTop then some "focus" else none

/-- P-LIVESTATE-01: a goal at the floor is never called the focus. -/
theorem resting_not_focus (p : Nat) (t : Bool) (h : p ≤ 10) : note p t = some "resting" := by
  simp [note, h]

end LiveState
