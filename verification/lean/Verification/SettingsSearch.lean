/-
The Settings window's search (owner 2026-12-06). P-SETTINGS-01, P-SETTINGS-02.

  apps/nous-mac/Sources/NousMac/SettingsCatalog.swift  `SettingsCatalog.search`, `SettingsCatalog.sections`

A blank query shows every section unchanged. Otherwise a section whose title holds the query keeps all its
rows, any other keeps the rows whose title or detail holds it, and a section left with no row is dropped.
"Holds the query" (trimmed, any case) is a predicate here: `titleHit` on a section's title, `rowHit` on a
row. Statements about this model; apps/nous-mac/Tests/NousMacTests/SettingsCatalogTests.swift runs the
real function on generated sections and queries.
-/

namespace SettingsSearch

structure Sec (R : Type) where
  key : Nat
  title : String
  rows : List R

variable {R : Type}

/-- The rows a non-blank query keeps in one section. -/
def keptRows (rowHit : R → Bool) (titleHit : String → Bool) (s : Sec R) : List R :=
  if titleHit s.title then s.rows else s.rows.filter rowHit

/-- One section under a non-blank query: shown with its kept rows, or dropped when none is kept. -/
def step (rowHit : R → Bool) (titleHit : String → Bool) (s : Sec R) : Option (Sec R) :=
  match keptRows rowHit titleHit s with
  | [] => none
  | rs => some { s with rows := rs }

/-- `SettingsCatalog.search`. -/
def search (blank : Bool) (rowHit : R → Bool) (titleHit : String → Bool) (ss : List (Sec R)) : List (Sec R) :=
  if blank then ss else ss.filterMap (step rowHit titleHit)

/-- Every row of a list of sections, in order. -/
def allRows : List (Sec R) → List R
  | [] => []
  | s :: ss => s.rows ++ allRows ss

theorem step_some {rowHit : R → Bool} {titleHit : String → Bool} {s t : Sec R}
    (h : step rowHit titleHit s = some t) :
    t.key = s.key ∧ t.title = s.title ∧ t.rows = keptRows rowHit titleHit s ∧ t.rows ≠ [] := by
  unfold step at h
  split at h
  · cases h
  · rename_i rs hne
    cases h
    exact ⟨rfl, rfl, rfl, hne⟩

theorem keptRows_sublist (rowHit : R → Bool) (titleHit : String → Bool) (s : Sec R) :
    (keptRows rowHit titleHit s).Sublist s.rows := by
  unfold keptRows
  split
  · exact List.Sublist.refl _
  · exact List.filter_sublist _

/-- P-SETTINGS-01: a blank query shows the sections unchanged. -/
theorem search_blank (rowHit : R → Bool) (titleHit : String → Bool) (ss : List (Sec R)) :
    search true rowHit titleHit ss = ss := by
  simp [search]

/-- P-SETTINGS-01: under a query, every section shown has a row, and every row shown holds the query or
sits in a section whose title does. -/
theorem search_shown_match (rowHit : R → Bool) (titleHit : String → Bool) (ss : List (Sec R))
    (t : Sec R) (ht : t ∈ search false rowHit titleHit ss) :
    t.rows ≠ [] ∧ ∀ r ∈ t.rows, rowHit r = true ∨ titleHit t.title = true := by
  simp only [search, Bool.false_eq_true, ↓reduceIte, List.mem_filterMap] at ht
  obtain ⟨s, _, hs⟩ := ht
  obtain ⟨_, htitle, hrows, hne⟩ := step_some hs
  refine ⟨hne, fun r hr => ?_⟩
  rw [hrows] at hr
  unfold keptRows at hr
  rw [htitle]
  split at hr
  · exact Or.inr (by assumption)
  · exact Or.inl (List.mem_filter.mp hr).2

/-- P-SETTINGS-01: nothing that matches is left out: a row that holds the query, or sits in a section
whose title does, is shown in that section. -/
theorem search_complete (rowHit : R → Bool) (titleHit : String → Bool) (ss : List (Sec R))
    (s : Sec R) (hs : s ∈ ss) (r : R) (hr : r ∈ s.rows) (hit : rowHit r = true ∨ titleHit s.title = true) :
    ∃ t ∈ search false rowHit titleHit ss, t.key = s.key ∧ r ∈ t.rows := by
  have hk : r ∈ keptRows rowHit titleHit s := by
    unfold keptRows
    split
    · exact hr
    · rename_i hno
      exact List.mem_filter.mpr ⟨hr, hit.resolve_right hno⟩
  cases hstep : keptRows rowHit titleHit s with
  | nil => rw [hstep] at hk; cases hk
  | cons a rest =>
    refine ⟨{ s with rows := a :: rest }, ?_, rfl, hstep ▸ hk⟩
    simp only [search, Bool.false_eq_true, ↓reduceIte, List.mem_filterMap]
    exact ⟨s, hs, by simp [step, hstep]⟩

/-- P-SETTINGS-01: order kept: the sections shown are the given ones in the given order. -/
theorem search_order (rowHit : R → Bool) (titleHit : String → Bool) (ss : List (Sec R)) :
    ((search false rowHit titleHit ss).map Sec.key).Sublist (ss.map Sec.key) := by
  simp only [search, Bool.false_eq_true, ↓reduceIte]
  induction ss with
  | nil => simp
  | cons s ss ih =>
    cases hs : step rowHit titleHit s with
    | none => simp only [List.filterMap_cons, hs, List.map_cons]; exact ih.cons _
    | some t =>
      simp only [List.filterMap_cons, hs, List.map_cons, (step_some hs).1]
      exact ih.cons₂ _

/-- The rows shown are some of the given rows, in order. -/
theorem search_rows_sublist (blank : Bool) (rowHit : R → Bool) (titleHit : String → Bool) (ss : List (Sec R)) :
    (allRows (search blank rowHit titleHit ss)).Sublist (allRows ss) := by
  cases blank
  · simp only [search, Bool.false_eq_true, ↓reduceIte]
    induction ss with
    | nil => exact List.Sublist.refl _
    | cons s ss ih =>
      cases hs : step rowHit titleHit s with
      | none =>
        simp only [List.filterMap_cons, hs, allRows]
        exact ih.trans (List.sublist_append_right _ _)
      | some t =>
        simp only [List.filterMap_cons, hs, allRows]
        rw [(step_some hs).2.2.1]
        exact (keptRows_sublist rowHit titleHit s).append ih
  · simp only [search, ↓reduceIte]
    exact List.Sublist.refl _

/-- P-SETTINGS-02: row ids unique in the catalog stay unique in whatever a search shows, so the window
draws each row once. -/
theorem search_ids_nodup {I : Type} (id : R → I) (blank : Bool) (rowHit : R → Bool)
    (titleHit : String → Bool) (ss : List (Sec R)) (h : ((allRows ss).map id).Nodup) :
    ((allRows (search blank rowHit titleHit ss)).map id).Nodup :=
  h.sublist ((search_rows_sublist blank rowHit titleHit ss).map id)

/-- P-SETTINGS-02: a catalog with no empty section keeps none under any query. -/
theorem search_no_empty_section (blank : Bool) (rowHit : R → Bool) (titleHit : String → Bool)
    (ss : List (Sec R)) (h : ∀ s ∈ ss, s.rows ≠ []) :
    ∀ t ∈ search blank rowHit titleHit ss, t.rows ≠ [] := by
  cases blank
  · exact fun t ht => (search_shown_match rowHit titleHit ss t ht).1
  · simpa [search] using h

#print axioms search_blank
#print axioms search_shown_match
#print axioms search_complete
#print axioms search_order
#print axioms search_ids_nodup
#print axioms search_no_empty_section

end SettingsSearch
