namespace ChatRecall

structure Turn where
  id : Nat
  isDialogue : Bool
  scalars : List Nat

def eligible (t : Turn) : Bool := t.isDialogue && !t.scalars.isEmpty

def hits (live : List Turn) (matchesQuery : Turn → Bool) : List Turn :=
  (live.filter (fun t => eligible t && matchesQuery t)).take 5

-- The window function selects neighboring IDs, never stored text.
def evidence (live : List Turn) (anchor : Nat) (inWindow : Turn → Bool) : List Turn :=
  let rows := live.filter eligible
  if rows.any (fun t => t.id == anchor) then (rows.filter inWindow).take 3 else []

def excerpt (t : Turn) : List Nat := t.scalars.take 256

-- P-RECALL-01
theorem boundedHits (live : List Turn) (q : Turn → Bool) :
    (hits live q).length ≤ 5 ∧
    ∀ t ∈ hits live q, t ∈ live ∧ eligible t = true ∧ q t = true := by
  constructor
  · simp [hits, Nat.min_le_left]
  · intro t ht
    exact (by simpa using List.mem_of_mem_take ht)

theorem liveEvidence (live : List Turn) (a : Nat) (w : Turn → Bool) :
    (evidence live a w).length ≤ 3 ∧
    ∀ t ∈ evidence live a w, t ∈ live ∧ eligible t = true ∧
      (excerpt t).length ≤ 256 ∧ (∃ u ∈ live, eligible u = true ∧ u.id = a) := by
  unfold evidence
  dsimp only
  split
  · rename_i h
    simp only [List.any_eq_true, List.mem_filter, beq_iff_eq] at h
    obtain ⟨u, ⟨hu, he⟩, ha⟩ := h
    refine ⟨by simp [Nat.min_le_left], ?_⟩
    intro t ht
    obtain ⟨ht', _⟩ := List.mem_filter.mp (List.mem_of_mem_take ht)
    obtain ⟨hl, hel⟩ := List.mem_filter.mp ht'
    exact ⟨hl, hel, by simp [excerpt, Nat.min_le_left], u, hu, he, ha⟩
  · simp

#print axioms boundedHits
#print axioms liveEvidence
end ChatRecall
