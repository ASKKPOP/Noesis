/-
Compaction of long context (2026-12-02, D-MIND-15). docs/superpowers/specs/2026-12-02-nous-compaction-design.md

  brain-rs/src/compact.rs   `due`, `cut` (later safe point first, else earlier), `apply`

The safety of a cut point is an abstract predicate here (`safe_cut` in the code); a growing, repeatedly compacted
conversation is verification/tla/Compact.tla; the property tests run the real code.
-/

namespace Compact

/-- `due`: over 80 % of the window. -/
def due (tokens window : Nat) : Bool := tokens * 100 > window * 80

/-- P-COMPACT-01: at or under 80 % nothing is due. -/
theorem compact_01_not_due (t w : Nat) (h : t * 100 ≤ w * 80) : due t w = false := by
  simp [due]; omega

/-- `cut`: from the budget start up to `last` the first safe point, else the nearest safe point below. -/
def cut (safe : Nat → Bool) (start last : Nat) : Option Nat :=
  match (List.range (last + 1 - start)).map (· + start) |>.find? safe with
  | some i => some i
  | none => ((List.range start).reverse.filter (· ≥ 1)).find? safe

/-- P-COMPACT-03: whatever cut is chosen is a safe one. -/
theorem compact_03_safe (safe : Nat → Bool) (start last i : Nat) (h : cut safe start last = some i) : safe i = true := by
  unfold cut at h
  split at h
  · rename_i j hj; cases h; exact List.find?_some hj
  · exact List.find?_some h

/-- P-COMPACT-02: a cut from the upper search never keeps fewer than the last 2 (it is at most `last`). -/
theorem compact_02_keeps_two (safe : Nat → Bool) (start last i : Nat) (hs : start ≤ last)
    (h : cut safe start last = some i) : i ≤ last := by
  unfold cut at h
  split at h
  · rename_i j hj
    cases h
    have hm := List.mem_of_find?_eq_some hj
    simp at hm
    omega
  · have hm := List.mem_of_find?_eq_some h
    simp at hm
    omega

/-- `apply`: the first turn is the summary, or the drop marker when there is none (P-COMPACT-04). -/
def firstTurn (summary : Option String) (dropped : Nat) : String :=
  match summary with
  | some s => if s.isEmpty then s!"[Earlier conversation dropped: {dropped} turns]" else s
  | none => s!"[Earlier conversation dropped: {dropped} turns]"

/-- P-COMPACT-04: compaction always yields a first turn, whatever the model did. -/
theorem compact_04_never_fails (n : Nat) : firstTurn none n = s!"[Earlier conversation dropped: {n} turns]" := rfl

/-- P-COMPACT-02: the kept turns are exactly the newest ones, in order. -/
def apply (turns : List α) (start : Nat) (first : α) : List α := first :: turns.drop start

theorem compact_02_kept_unchanged (turns : List α) (start : Nat) (first : α) :
    (apply turns start first).tail = turns.drop start := rfl

end Compact
