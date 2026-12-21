import Init.Data.List.Sort.Lemmas

namespace Stage0DockerObservation

-- P-GRIDPROOF-04: equality of sorted lists is precisely permutation equality,
-- including repeated entries. Every other observed field remains exact.
def normalize (xs : List Nat) : List Nat := xs.mergeSort (fun a b => decide (a ≤ b))

private theorem normalizedPerm (xs : List Nat) : List.Perm (normalize xs) xs :=
  List.mergeSort_perm xs _

private theorem normalizedSorted (xs : List Nat) :
    (normalize xs).Pairwise (fun a b => decide (a ≤ b) = true) := by
  exact List.sorted_mergeSort (le := fun a b : Nat => decide (a ≤ b))
    (fun _ _ _ ab bc => decide_eq_true (Nat.le_trans (of_decide_eq_true ab) (of_decide_eq_true bc)))
    (fun a b => by
      simp only [Bool.or_eq_true, decide_eq_true_eq]
      exact Nat.le_total a b) xs

theorem normalizedIffPermutation (xs ys : List Nat) :
    normalize xs = normalize ys ↔ List.Perm xs ys := by
  constructor
  · intro h
    have p : List.Perm (normalize xs) ys := by rw [h]; exact normalizedPerm ys
    exact (normalizedPerm xs).symm.trans p
  · intro h
    exact List.Perm.eq_of_sorted (le := fun a b : Nat => decide (a ≤ b) = true)
      (fun a b _ _ ab ba => Nat.le_antisymm (of_decide_eq_true ab) (of_decide_eq_true ba))
      (normalizedSorted xs) (normalizedSorted ys)
      ((normalizedPerm xs).trans (h.trans (normalizedPerm ys).symm))

#print axioms normalizedIffPermutation
end Stage0DockerObservation
