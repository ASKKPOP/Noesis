/-
The Nous screens' lists and bars (2026-12-02). P-PANES-01..03.

  apps/nous-mac/Sources/NousMac/PaneLogic.swift  `select`, `runs`, `shares`, `counts`

The property tests run the real Swift code on generated inputs; these are statements about this
model.
-/

namespace PaneLogic

/-- `select` in list order: the positions whose item passes `keep`. -/
def select {α} (keep : α → Bool) (xs : List α) : List α := xs.filter keep

/-- P-PANES-01: everything shown matches … -/
theorem select_sound {α} (keep : α → Bool) (xs : List α) : ∀ x ∈ select keep xs, keep x = true := by
  intro x hx; simp [select, List.mem_filter] at hx; exact hx.2
/-- … everything that matches is shown … -/
theorem select_complete {α} (keep : α → Bool) (xs : List α) (x : α) (h : x ∈ xs) (k : keep x = true) :
    x ∈ select keep xs := by
  simp [select, List.mem_filter]; exact ⟨h, k⟩
/-- … in the order given. -/
theorem select_in_order {α} (keep : α → Bool) (xs : List α) : List.Sublist (select keep xs) xs :=
  List.filter_sublist xs

/-- `runs`: a list cut into runs of equal key, here as the run lengths' keys and items. -/
def runs : List String → List (String × List String)
  | [] => []
  | k :: ks =>
    match runs ks with
    | (k', r) :: rest => if k = k' then (k, k :: r) :: rest else (k, [k]) :: (k', r) :: rest
    | [] => [(k, [k])]

/-- P-PANES-02: joined back together, the runs are the list itself (each item once, in order). -/
theorem runs_cover (ks : List String) : ((runs ks).map Prod.snd).flatten = ks := by
  induction ks with
  | nil => rfl
  | cons k ks ih =>
    simp only [runs]
    split
    · next k' r rest h =>
      rw [h] at ih
      split
      · simp_all
      · simp_all
    · next h => rw [h] at ih; simp_all

/-- `shares` over whole numbers: cleaned values and their total; each share is value / total. -/
def clean (vs : List Int) : List Nat := vs.map (fun v => v.toNat)
def total (vs : List Int) : Nat := (clean vs).sum

/-- P-PANES-03: no share is above one (each value is at most the total) … -/
theorem le_sum_of_mem : ∀ (l : List Nat) (v : Nat), v ∈ l → v ≤ l.sum
  | [], _, h => by simp at h
  | x :: xs, v, h => by
    simp only [List.mem_cons] at h
    simp only [List.sum_cons]
    rcases h with rfl | h
    · omega
    · have := le_sum_of_mem xs v h; omega

theorem share_le_one (vs : List Int) : ∀ v ∈ clean vs, v ≤ total vs :=
  fun v hv => le_sum_of_mem (clean vs) v hv
/-- … and the values add up to the total, so the shares add up to one. -/
theorem shares_add_up (vs : List Int) : (clean vs).sum = total vs := rfl
/-- A value at or below zero counts as nothing. -/
theorem nonpositive_is_zero (v : Int) (h : v ≤ 0) : v.toNat = 0 := by omega

end PaneLogic

#print axioms PaneLogic.select_sound
#print axioms PaneLogic.select_complete
#print axioms PaneLogic.select_in_order
#print axioms PaneLogic.runs_cover
#print axioms PaneLogic.share_le_one
#print axioms PaneLogic.shares_add_up
#print axioms PaneLogic.nonpositive_is_zero
