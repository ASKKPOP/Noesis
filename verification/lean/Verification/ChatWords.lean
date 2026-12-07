/-
The word Chat shows while the Nous works (owner 2026-12-06). P-CHATWORD-01, P-CHATWORD-02.

  apps/nous-mac/Sources/NousMac/WorkingWords.swift  `WorkingWords.order`, `WorkingWords.word`

A turn shuffles the word list once (`order` is a permutation of `all`) and shows
`order[tick % order.length]`, `tick` being how many intervals the turn has run. Statements about this
model; apps/nous-mac/Tests/NousMacTests/WorkingWordsTests.swift runs the real functions on
generated seeds and ticks.
-/

namespace ChatWords

/-- `WorkingWords.word`: the word shown `tick` intervals into the turn. -/
def word (order : List String) (h : 0 < order.length) (tick : Nat) : String :=
  order[tick % order.length]'(Nat.mod_lt _ h)

/-- P-CHATWORD-01: the word shown is one of the turn's words, so one of the list's. -/
theorem word_mem (all order : List String) (hp : order.Perm all) (h : 0 < order.length) (t : Nat) :
    word order h t ∈ all :=
  hp.subset (List.getElem_mem _)

/-- Two different places in a list without repeats hold different words. -/
theorem getElem_ne_of_nodup (l : List String) (hnd : l.Nodup) (i j : Nat) (hi : i < l.length)
    (hj : j < l.length) (hij : i ≠ j) : l[i] ≠ l[j] := by
  rcases Nat.lt_or_gt_of_ne hij with h | h
  · exact List.pairwise_iff_getElem.mp hnd i j hi hj h
  · exact fun e => List.pairwise_iff_getElem.mp hnd j i hj hi h e.symm

/-- `(t + 1) % n` is not `t % n` once there are two words or more. -/
theorem next_mod_ne (n t : Nat) (h2 : 2 ≤ n) : t % n ≠ (t + 1) % n := by
  intro e
  have hn : 0 < n := by omega
  have hlt : t % n < n := Nat.mod_lt _ hn
  rcases Nat.lt_or_ge (t % n + 1) n with h | h
  · have : (t + 1) % n = t % n + 1 := by rw [Nat.add_mod, Nat.mod_eq_of_lt (by omega : 1 < n),
      Nat.mod_eq_of_lt h]
    omega
  · have hz : (t + 1) % n = 0 := by
      have : t % n + 1 = n := by omega
      rw [Nat.add_mod, Nat.mod_eq_of_lt (by omega : 1 < n), this, Nat.mod_self]
    omega

/-- P-CHATWORD-02: two words shown one after the other are never the same, when the list has no
repeats and at least two words (a shuffle of such a list has neither). -/
theorem word_next_differs (all order : List String) (hp : order.Perm all) (hnd : all.Nodup)
    (h2 : 2 ≤ order.length) (t : Nat) :
    word order (by omega) t ≠ word order (by omega) (t + 1) :=
  getElem_ne_of_nodup order (hp.nodup_iff.mpr hnd) _ _ _ _ (next_mod_ne _ t h2)

/-- P-CHATWORD-02: in each run through the list (ticks `k*n` to `k*n + n - 1`) every word of the
turn comes up. -/
theorem every_word_each_run (order : List String) (h : 0 < order.length) (k : Nat) (w : String)
    (hw : w ∈ order) :
    ∃ t, k * order.length ≤ t ∧ t < (k + 1) * order.length ∧ word order h t = w := by
  obtain ⟨i, hi, rfl⟩ := List.getElem_of_mem hw
  refine ⟨k * order.length + i, by omega, by rw [Nat.succ_mul]; omega, ?_⟩
  simp only [word]
  congr 1
  rw [Nat.mul_comm, Nat.mul_add_mod, Nat.mod_eq_of_lt hi]

#print axioms word_mem
#print axioms word_next_differs
#print axioms every_word_each_run

end ChatWords
