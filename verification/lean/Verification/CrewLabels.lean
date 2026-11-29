/-
Model of `declutter` in `viz-rs/src/crew_labels.rs`: which name labels of the crew view show. The labels
come in their priority order (rank, then list position — the Rust sorts by that key first; the sort
itself is checked by the property tests, viz-rs/tests/crew_labels_prop.rs); each label shows unless it
overlaps a label already shown. `keep` is the list of shown labels (newest first), `go` the show/hide
decision of each label in turn. Nothing is bounded: any labels, any overlap test `ov` (for screen
rectangles, `overlaps` below, which is symmetric).
-/

namespace CrewLabels

variable {α : Type}

/-- The labels shown, newest first, after deciding `l` with `acc` already shown. -/
def keep (ov : α → α → Bool) : List α → List α → List α
  | acc, [] => acc
  | acc, b :: rest => if acc.any (ov b) then keep ov acc rest else keep ov (b :: acc) rest

/-- Each label's decision in turn: true = shown. -/
def go (ov : α → α → Bool) : List α → List α → List Bool
  | _, [] => []
  | acc, b :: rest => if acc.any (ov b) then false :: go ov acc rest else true :: go ov (b :: acc) rest

theorem keep_pairwise (ov : α → α → Bool) (l acc : List α) (h : acc.Pairwise (fun a b => ov a b = false)) :
    (keep ov acc l).Pairwise (fun a b => ov a b = false) := by
  induction l generalizing acc with
  | nil => simpa [keep] using h
  | cons b rest ih =>
    unfold keep
    split
    · exact ih acc h
    · rename_i hb
      apply ih
      refine List.pairwise_cons.mpr ⟨?_, h⟩
      intro s hs
      have := List.any_eq_false.mp (by simpa using hb) s hs
      simpa using this

/-- P-CREWLABEL-01: no shown label overlaps a label shown before it (with a symmetric `ov`: no two shown overlap). -/
theorem shown_never_overlap (ov : α → α → Bool) (l : List α) :
    (keep ov [] l).Pairwise (fun a b => ov a b = false) :=
  keep_pairwise ov l [] List.Pairwise.nil

theorem keep_sub (ov : α → α → Bool) (l acc : List α) : ∀ s ∈ keep ov acc l, s ∈ acc ∨ s ∈ l := by
  induction l generalizing acc with
  | nil => intro s hs; exact Or.inl (by simpa [keep] using hs)
  | cons b rest ih =>
    intro s hs
    unfold keep at hs
    split at hs
    · rcases ih acc s hs with h | h
      · exact Or.inl h
      · exact Or.inr (List.mem_cons_of_mem b h)
    · rcases ih (b :: acc) s hs with h | h
      · rcases List.mem_cons.mp h with h | h
        · exact Or.inr (h ▸ List.mem_cons_self s rest)
        · exact Or.inl h
      · exact Or.inr (List.mem_cons_of_mem b h)

/-- P-CREWLABEL-02: a label shown before `b` is one ranked above it (earlier in priority order). -/
theorem shown_before_is_above (ov : α → α → Bool) (pre : List α) : ∀ s ∈ keep ov [] pre, s ∈ pre := by
  intro s hs
  rcases keep_sub ov pre [] s hs with h | h
  · cases h
  · exact h

theorem go_append (ov : α → α → Bool) (pre rest acc : List α) :
    go ov acc (pre ++ rest) = go ov acc pre ++ go ov (keep ov acc pre) rest := by
  induction pre generalizing acc with
  | nil => simp [go, keep]
  | cons b pre ih =>
    simp only [List.cons_append, go, keep]
    split <;> simp [ih]

/-- P-CREWLABEL-02: the decision on `b` is "shown exactly when it overlaps no label shown before it". -/
theorem decision_at (ov : α → α → Bool) (pre post : List α) (b : α) :
    ∃ rest, go ov [] (pre ++ b :: post) = go ov [] pre ++ (!((keep ov [] pre).any (ov b))) :: rest := by
  rw [go_append]
  cases h : (keep ov [] pre).any (ov b) with
  | true => exact ⟨go ov (keep ov [] pre) post, by simp only [go, h]; simp⟩
  | false => exact ⟨go ov (b :: keep ov [] pre) post, by simp only [go, h]; simp⟩

/-- P-CREWLABEL-02: a hidden label overlaps a shown label ranked above it. -/
theorem hidden_has_witness (ov : α → α → Bool) (pre : List α) (b : α) (h : (keep ov [] pre).any (ov b) = true) :
    ∃ s, s ∈ pre ∧ s ∈ keep ov [] pre ∧ ov b s = true := by
  obtain ⟨s, hs, hov⟩ := List.any_eq_true.mp h
  exact ⟨s, shown_before_is_above ov pre s hs, hs, hov⟩

/-- P-CREWLABEL-02: the top-ranked label always shows. -/
theorem top_shown (ov : α → α → Bool) (b : α) (post : List α) : (go ov [] (b :: post)).head? = some true := by
  simp [go]

/-- One decision per label. -/
theorem go_length (ov : α → α → Bool) (l acc : List α) : (go ov acc l).length = l.length := by
  induction l generalizing acc with
  | nil => rfl
  | cons b rest ih => unfold go; split <;> simp [ih]

/-- Screen rectangles (integer pixels in the model). -/
structure Box where
  x0 : Int
  y0 : Int
  x1 : Int
  y1 : Int

/-- `overlaps` in crew_labels.rs: they share some area; touching edges do not count. -/
def overlaps (a b : Box) : Bool := decide (a.x0 < b.x1) && decide (b.x0 < a.x1) && decide (a.y0 < b.y1) && decide (b.y0 < a.y1)

/-- Overlap is symmetric, so `shown_never_overlap` covers every pair of shown labels. -/
theorem overlaps_comm (a b : Box) : overlaps a b = overlaps b a := by
  unfold overlaps
  cases decide (a.x0 < b.x1) <;> cases decide (b.x0 < a.x1) <;> cases decide (a.y0 < b.y1) <;> cases decide (b.y0 < a.y1) <;> rfl

/-- P-CREWLABEL-01 for rectangles, both ways round: no two shown labels overlap. -/
theorem shown_rects_never_overlap (l : List Box) :
    (keep overlaps [] l).Pairwise (fun a b => overlaps a b = false ∧ overlaps b a = false) :=
  (shown_never_overlap overlaps l).imp (fun h => ⟨h, (overlaps_comm _ _) ▸ h⟩)

end CrewLabels

#print axioms CrewLabels.shown_never_overlap
#print axioms CrewLabels.shown_rects_never_overlap
#print axioms CrewLabels.shown_before_is_above
#print axioms CrewLabels.decision_at
#print axioms CrewLabels.hidden_has_witness
#print axioms CrewLabels.top_shown
#print axioms CrewLabels.go_length
