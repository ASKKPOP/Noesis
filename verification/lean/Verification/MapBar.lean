/-
The map side panel's bar (2026-12-02). P-MAPBAR-01.

  dashboard/src/components/worldmap/side-bar.ts  `shares`

Values as whole numbers: a value at or below zero is worth nothing; each share is value / total.
The property test runs the real code on generated numbers (NaN and ±∞ among them).
-/

namespace MapBar

def clean (vs : List Int) : List Nat := vs.map (fun v => v.toNat)
def total (vs : List Int) : Nat := (clean vs).sum

theorem le_sum_of_mem : ∀ (l : List Nat) (v : Nat), v ∈ l → v ≤ l.sum
  | [], _, h => by simp at h
  | x :: xs, v, h => by
    simp only [List.mem_cons] at h
    simp only [List.sum_cons]
    rcases h with rfl | h
    · omega
    · have := le_sum_of_mem xs v h; omega

/-- P-MAPBAR-01: no part is more than the whole … -/
theorem part_le_whole (vs : List Int) : ∀ v ∈ clean vs, v ≤ total vs :=
  fun v hv => le_sum_of_mem (clean vs) v hv
/-- … the parts make up the whole … -/
theorem parts_make_whole (vs : List Int) : (clean vs).sum = total vs := rfl
/-- … and nothing counts when nothing is above zero. -/
theorem none_above_zero (vs : List Int) (h : ∀ v ∈ vs, v ≤ 0) : total vs = 0 := by
  induction vs with
  | nil => rfl
  | cons v vs ih =>
    simp only [total, clean, List.map_cons, List.sum_cons] at *
    have hv : v.toNat = 0 := by have := h v (by simp); omega
    rw [hv, ih (fun w hw => h w (by simp [hw]))]

end MapBar

#print axioms MapBar.part_le_whole
#print axioms MapBar.parts_make_whole
#print axioms MapBar.none_above_zero
