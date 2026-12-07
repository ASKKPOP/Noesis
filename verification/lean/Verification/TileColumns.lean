/-
The figure tiles' column count (2026-12-05). P-TILE-01.

  apps/nous-mac/Sources/NousMac/TileStrip.swift  `TileColumns.count`

`fit` is how many tiles of the least width fit the line (the Swift code works it out from the widths and keeps it
at least 1). The rest is whole numbers: the columns, the rows they need, then the columns evened out over those rows.
The property tests run the real Swift code on generated widths.
-/

namespace TileColumns

def count (n fit : Nat) : Nat :=
  if n = 0 then 1 else
    let c := min n (max 1 fit)
    let r := (n + c - 1) / c
    (n + r - 1) / r

/-- The rows the first column count needs, and a fact about them: `n ≤ c * r`, and at least one row. -/
theorem rows_cover (n c : Nat) (hc : 0 < c) (hcn : c ≤ n) :
    n ≤ c * ((n + c - 1) / c) ∧ 1 ≤ (n + c - 1) / c := by
  have h := Nat.div_add_mod (n + c - 1) c
  have hm := Nat.mod_lt (n + c - 1) hc
  refine ⟨by omega, ?_⟩
  exact (Nat.le_div_iff_mul_le hc).2 (by omega)

/-- P-TILE-01: with tiles to show, at least one column, never more than the tiles, and never more than fit the line. -/
theorem tile_01_bounds (n fit : Nat) (hn : 0 < n) :
    1 ≤ count n fit ∧ count n fit ≤ n ∧ count n fit ≤ max 1 fit := by
  unfold count
  have hn0 : n ≠ 0 := by omega
  simp only [hn0, if_false]
  have hc : 0 < min n (max 1 fit) := by omega
  have hcn : min n (max 1 fit) ≤ n := Nat.min_le_left _ _
  obtain ⟨hcov, hr⟩ := rows_cover n (min n (max 1 fit)) hc hcn
  generalize (n + min n (max 1 fit) - 1) / min n (max 1 fit) = r at hcov hr
  have hr0 : 0 < r := hr
  have up : (n + r - 1) / r ≤ min n (max 1 fit) := by
    apply Nat.le_of_lt_succ
    rw [Nat.div_lt_iff_lt_mul hr0, Nat.succ_mul]
    have := Nat.mul_comm (min n (max 1 fit)) r
    omega
  have lo : 1 ≤ (n + r - 1) / r := (Nat.le_div_iff_mul_le hr0).2 (by omega)
  refine ⟨lo, ?_, ?_⟩ <;> omega

/-- P-TILE-01: when every tile fits the line, they all go on it. -/
theorem tile_01_one_line (n fit : Nat) (hn : 0 < n) (hf : n ≤ fit) : count n fit = n := by
  unfold count
  have hn0 : n ≠ 0 := by omega
  have hm : min n (max 1 fit) = n := by omega
  simp only [hn0, if_false, hm]
  have h1 : (n + n - 1) / n = 1 := by
    apply Nat.div_eq_of_lt_le <;> omega
  rw [h1]
  simp

end TileColumns
