/-
The Dashboard's wrapping chip strip (2026-12-03). P-FLOW-01.

  apps/nous-mac/Sources/NousMac/FlowLayout.swift  `FlowRows.rows`

Items are modelled by their widths (natural numbers); `go` is the greedy loop: the current line, the width it uses.
The property tests run the real Swift code on generated widths.
-/

namespace FlowRows

def go (maxW sp : Nat) : List Nat → List Nat → Nat → List (List Nat)
  | [], line, _ => if line = [] then [] else [line]
  | w :: ws, line, used =>
    if line = [] then go maxW sp ws [w] w
    else if used + sp + w ≤ maxW then go maxW sp ws (line ++ [w]) (used + sp + w)
    else line :: go maxW sp ws [w] w

def rows (maxW sp : Nat) (ws : List Nat) : List (List Nat) := go maxW sp ws [] 0

/-- Joined back together, the lines are the current line and then the rest, in order. -/
theorem go_flatten (maxW sp : Nat) (ws line : List Nat) (used : Nat) :
    (go maxW sp ws line used).flatten = line ++ ws := by
  induction ws generalizing line used with
  | nil => unfold go; split <;> simp_all
  | cons w ws ih =>
    unfold go
    split
    · rename_i h; subst h; simp [ih]
    · split
      · simp [ih]
      · simp [ih]

/-- P-FLOW-01: every item appears once, in order. -/
theorem flow_01_order (maxW sp : Nat) (ws : List Nat) : (rows maxW sp ws).flatten = ws := by
  simp [rows, go_flatten]

/-- No line `go` makes is empty. -/
theorem go_nonempty (maxW sp : Nat) (ws line : List Nat) (used : Nat) :
    ∀ r ∈ go maxW sp ws line used, r ≠ [] := by
  induction ws generalizing line used with
  | nil => unfold go; split <;> simp_all
  | cons w ws ih =>
    unfold go
    split
    · exact ih _ _
    · split
      · exact ih _ _
      · rename_i hl _
        intro r hr
        rcases List.mem_cons.mp hr with rfl | hr
        · exact hl
        · exact ih _ _ r hr

/-- P-FLOW-01: no line is empty. -/
theorem flow_01_nonempty (maxW sp : Nat) (ws : List Nat) : ∀ r ∈ rows maxW sp ws, r ≠ [] :=
  go_nonempty maxW sp ws [] 0

end FlowRows
