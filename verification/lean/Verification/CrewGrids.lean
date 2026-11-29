/-
Model of `viz-rs/src/crew_grids.rs` (and `dashboard/src/components/worldmap/crew-grids.ts`): which Grid the
crew view's camera goes to, and what a click on the far, forming Grids (Moon, Mars) is. `gridTarget` maps a
name to a Grid; `aimAfter` is the camera's aim after the page asks for a name. `resolve` decides a click from
the Genesis parcel the ray picks, how far along it Genesis's bounds start, and how far it is to each forming
Grid it meets. Distances are whole numbers here (the Rust has floats; a distance that is not a number is
ignored there, checked by the property tests only). Nothing is bounded.
-/

namespace CrewGrids

inductive Grid | genesis | moon | mars
  deriving DecidableEq, Repr

/-- The Grid a name means: only "genesis", "moon" or "mars". -/
def gridTarget (s : String) : Option Grid :=
  if s = "genesis" then some .genesis else if s = "moon" then some .moon else if s = "mars" then some .mars else none

/-- The camera's aim after the page asks for `s`: that Grid, or where it was. -/
def aimAfter (cur : Grid) (s : String) : Grid := (gridTarget s).getD cur

/-- P-CREWGRIDS-01: a target comes only from its own name. -/
theorem target_only_from_its_name (s : String) (g : Grid) (h : gridTarget s = some g) :
    (s = "genesis" ∧ g = .genesis) ∨ (s = "moon" ∧ g = .moon) ∨ (s = "mars" ∧ g = .mars) := by
  unfold gridTarget at h
  split at h
  · simp_all
  · split at h
    · simp_all
    · split at h
      · simp_all
      · simp at h

/-- P-CREWGRIDS-01: any other input leaves the camera where it is. -/
theorem other_input_leaves_camera (cur : Grid) (s : String)
    (h1 : s ≠ "genesis") (h2 : s ≠ "moon") (h3 : s ≠ "mars") : aimAfter cur s = cur := by
  simp [aimAfter, gridTarget, h1, h2, h3]

/-- P-CREWGRIDS-01: each Grid's own name aims the camera there, wherever it was. -/
theorem names_aim (cur : Grid) :
    aimAfter cur "genesis" = .genesis ∧ aimAfter cur "moon" = .moon ∧ aimAfter cur "mars" = .mars := by
  simp [aimAfter, gridTarget]

inductive Click | parcel (k : Nat) | grid (g : Grid) | nothing
  deriving DecidableEq, Repr

/-- One forming Grid hit, folded into the nearest so far (an earlier one wins a tie); Genesis and misses are skipped. -/
def step (acc : Option (Grid × Nat)) : Grid × Option Nat → Option (Grid × Nat)
  | (_, none) => acc
  | (g, some t) =>
    if g = .genesis then acc
    else match acc with
      | none => some (g, t)
      | some (b, u) => if t < u then some (g, t) else some (b, u)

/-- What a click is. -/
def resolve (parcel : Option Nat) (genesis : Option Nat) (hits : List (Grid × Option Nat)) : Click :=
  match parcel with
  | some k => .parcel k
  | none =>
    match hits.foldl step none, genesis with
    | some (g, _), none => .grid g
    | some (g, t), some u => if t < u then .grid g else .nothing
    | none, _ => .nothing

theorem fold_from (hits : List (Grid × Option Nat)) (acc : Option (Grid × Nat)) (g : Grid) (t : Nat)
    (h : hits.foldl step acc = some (g, t)) :
    acc = some (g, t) ∨ ((g, some t) ∈ hits ∧ g ≠ .genesis) := by
  induction hits generalizing acc with
  | nil => exact Or.inl (by simpa using h)
  | cons x rest ih =>
    simp only [List.foldl] at h
    rcases ih _ h with h' | ⟨hm, hg⟩
    · obtain ⟨xg, xt⟩ := x
      cases xt with
      | none => exact Or.inl (by simpa [step] using h')
      | some xt =>
        simp only [step] at h'
        split at h'
        · exact Or.inl h'
        · rename_i hne
          split at h'
          · cases h'; exact Or.inr ⟨by simp, hne⟩
          · split at h'
            · cases h'; exact Or.inr ⟨by simp, hne⟩
            · rename_i b u _ _; left; simp_all
    · exact Or.inr ⟨List.mem_cons_of_mem _ hm, hg⟩

/-- The nearest Grid is at most as far as every forming Grid hit. -/
theorem fold_min (hits : List (Grid × Option Nat)) (acc : Option (Grid × Nat)) (g : Grid) (t : Nat)
    (h : hits.foldl step acc = some (g, t)) :
    (∀ b u, acc = some (b, u) → t ≤ u) ∧ (∀ x v, (x, some v) ∈ hits → x ≠ .genesis → t ≤ v) := by
  induction hits generalizing acc with
  | nil =>
    simp at h; subst h
    exact ⟨fun b u hu => by cases hu; exact Nat.le_refl _, fun _ _ hm => by simp at hm⟩
  | cons y rest ih =>
    simp only [List.foldl] at h
    obtain ⟨ha, hr⟩ := ih _ h
    obtain ⟨yg, yt⟩ := y
    refine ⟨?_, ?_⟩
    · intro b u hu
      subst hu
      cases yt with
      | none => exact ha b u (by simp [step])
      | some yt =>
        simp only [step] at ha
        by_cases hg : yg = .genesis
        · exact ha b u (by simp [hg])
        · by_cases hlt : yt < u
          · have := ha yg yt (by simp [hg, hlt]); omega
          · exact ha b u (by simp [hg, hlt])
    · intro x v hm hx
      rcases List.mem_cons.mp hm with he | hm
      · simp only [Prod.mk.injEq] at he
        obtain ⟨h1, h2⟩ := he
        subst h2
        subst h1
        simp only [step] at ha
        by_cases hg : x = .genesis
        · exact absurd hg hx
        · cases acc with
          | none => exact ha x v (by simp [hg])
          | some p =>
            obtain ⟨b, u⟩ := p
            by_cases hlt : v < u
            · exact ha x v (by simp [hg, hlt])
            · have := ha b u (by simp [hg, hlt]); omega
      · exact hr x v hm hx

/-- P-CREWGRIDS-02: a click that picks a Genesis parcel is that parcel. -/
theorem parcel_wins (k : Nat) (genesis : Option Nat) (hits : List (Grid × Option Nat)) :
    resolve (some k) genesis hits = .parcel k := rfl

/-- P-CREWGRIDS-02: a click is a forming Grid only with no parcel picked, only Moon or Mars, only one the ray
met, the nearest of them, and before Genesis's bounds. So a click on a forming Grid never names a parcel. -/
theorem grid_click (p : Option Nat) (genesis : Option Nat) (hits : List (Grid × Option Nat)) (g : Grid)
    (h : resolve p genesis hits = .grid g) :
    p = none ∧ g ≠ .genesis ∧ ∃ t, (g, some t) ∈ hits ∧ (∀ x v, (x, some v) ∈ hits → x ≠ .genesis → t ≤ v) ∧
      (∀ u, genesis = some u → t < u) := by
  cases p with
  | some k => simp [resolve] at h
  | none =>
    simp only [resolve] at h
    split at h
    · rename_i g' t hf
      cases h
      rcases fold_from hits none g t hf with h0 | ⟨hm, hg⟩
      · simp at h0
      · exact ⟨rfl, hg, t, hm, (fold_min hits none g t hf).2, fun u hu => by simp_all⟩
    · rename_i g' t u hf
      split at h
      · rename_i hlt
        cases h
        rcases fold_from hits none g t hf with h0 | ⟨hm, hg⟩
        · simp at h0
        · exact ⟨rfl, hg, t, hm, (fold_min hits none g t hf).2, fun u' hu => by simp_all⟩
      · simp at h
    · simp at h

/-- P-CREWGRIDS-02: with no parcel picked, a click is never a parcel. -/
theorem no_parcel_no_room (genesis : Option Nat) (hits : List (Grid × Option Nat)) (k : Nat) :
    resolve none genesis hits ≠ .parcel k := by
  simp only [resolve]
  split
  · simp
  · split <;> simp
  · simp

#print axioms target_only_from_its_name
#print axioms other_input_leaves_camera
#print axioms names_aim
#print axioms grid_click
#print axioms parcel_wins
#print axioms no_parcel_no_room

end CrewGrids
