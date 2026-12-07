/-
Model of the crew-model layout of the Bevy outside view (D-V3-45/46):
`dashboard/src/components/worldmap/crew-layout.ts` and its Rust twin `viz-rs/src/crew_layout.rs`.

`cellBounds`: section s (1-based) of a wing's n spans u ∈ [−1 + 2(s−1)/n, −1 + 2s/n]; deck d spans
r ∈ [R − d·h, R − (d−1)·h]. The wing's shell runs from rIn = R − D·h − 2 to rOut = R + 2 (D decks).
Here u is scaled by n (so it is a whole number: U = n·u = 2(s−1) − n … 2s − n) and the 2 m of hull is
any `c > 0`; lengths are integers (any unit). Nothing is bounded: any n, D, h, R.

How a cell sits in 3D (radial(r, θ + u·arc/2, xc + u·twist + across)) is not modelled here: the
property tests map points back from 3D on generated models (crew-layout.property.test.ts).
-/

namespace CrewLayout

/-! ## A cell's place in its wing (P-CREWLAYOUT-01) -/

/-- u0, u1 of section s of n, scaled by n. -/
def u0 (n s : Int) : Int := 2 * (s - 1) - n
def u1 (n s : Int) : Int := 2 * s - n
/-- rLo, rHi of deck d. -/
def rLo (R h d : Int) : Int := R - d * h
def rHi (R h d : Int) : Int := R - (d - 1) * h
/-- The shell's inner and outer hull of a wing with D decks and hull `c`. -/
def rIn (R h D c : Int) : Int := R - D * h - c
def rOut (R c : Int) : Int := R + c

theorem sub_one_mul (d h : Int) : (d - 1) * h = d * h - h := by
  rw [Int.sub_mul, Int.one_mul]

/-- P-CREWLAYOUT-01: a parcel at section 1 ≤ s ≤ n and deck 1 ≤ d ≤ D lies inside its wing's shell:
along the wing between its ends, and strictly between its inner and outer hull. -/
theorem cell_in_shell (n s R h D c d : Int) (hs1 : 1 ≤ s) (hsn : s ≤ n) (hd1 : 1 ≤ d) (hdD : d ≤ D)
    (hh : 0 < h) (hc : 0 < c) :
    -n ≤ u0 n s ∧ u0 n s < u1 n s ∧ u1 n s ≤ n ∧
    rIn R h D c < rLo R h d ∧ rLo R h d < rHi R h d ∧ rHi R h d < rOut R c := by
  have hdh : d * h ≤ D * h := Int.mul_le_mul_of_nonneg_right hdD (Int.le_of_lt hh)
  have hd0 : 0 ≤ (d - 1) * h := Int.mul_nonneg (by omega) (Int.le_of_lt hh)
  have hsub := sub_one_mul d h
  unfold u0 u1 rLo rHi rIn rOut
  generalize d * h = x at *
  generalize D * h = y at *
  generalize (d - 1) * h = z at *
  omega

/-! ## Cells do not overlap (P-CREWLAYOUT-02) -/

/-- Two cells of one wing are apart: their u ranges or their r ranges meet at most at an edge. -/
def apart (n R h s d s' d' : Int) : Prop :=
  u1 n s ≤ u0 n s' ∨ u1 n s' ≤ u0 n s ∨ rHi R h d ≤ rLo R h d' ∨ rHi R h d' ≤ rLo R h d

theorem deck_below (R h d d' : Int) (hh : 0 < h) (hlt : d < d') : rHi R h d' ≤ rLo R h d := by
  have : d * h ≤ (d' - 1) * h := Int.mul_le_mul_of_nonneg_right (by omega) (Int.le_of_lt hh)
  unfold rHi rLo
  omega

/-- P-CREWLAYOUT-02: two parcels at different addresses of one wing have cells that do not overlap. -/
theorem cells_apart (n R h s d s' d' : Int) (hh : 0 < h) (hne : s ≠ s' ∨ d ≠ d') :
    apart n R h s d s' d' := by
  unfold apart
  by_cases hs : s = s'
  · have hd : d ≠ d' := by rcases hne with h1 | h1; exact absurd hs h1; exact h1
    rcases Int.lt_or_gt_of_ne hd with hlt | hgt
    · exact Or.inr (Or.inr (Or.inr (deck_below R h d d' hh hlt)))
    · exact Or.inr (Or.inr (Or.inl (deck_below R h d' d hh hgt)))
  · rcases Int.lt_or_gt_of_ne hs with hlt | hgt
    · left; unfold u1 u0; omega
    · right; left; unfold u1 u0; omega

/-- The sections tile the wing: each ends where the next begins, the first at −n, the last at n. -/
theorem sections_tile (n s : Int) : u1 n s = u0 n (s + 1) ∧ u0 n 1 = -n ∧ u1 n n = n := by
  unfold u0 u1; omega

/-! ## One cell per address (P-CREWLAYOUT-02) -/

variable {α : Type} [DecidableEq α]

/-- `layoutCrew` over the parcels' addresses: the first parcel at an address is drawn, a later one
at the same address is not. -/
def keep : List α → List α → List α
  | _, [] => []
  | seen, a :: as => if a ∈ seen then keep seen as else a :: keep (a :: seen) as

theorem keep_spec (xs : List α) : ∀ (seen : List α),
    (keep seen xs).Nodup ∧ (∀ x ∈ keep seen xs, x ∉ seen) ∧ (∀ x ∈ xs, x ∉ seen → x ∈ keep seen xs) := by
  induction xs with
  | nil => intro seen; simp [keep]
  | cons a as ih =>
      intro seen
      by_cases ha : a ∈ seen
      · simp only [keep, ha, if_true]
        obtain ⟨h1, h2, h3⟩ := ih seen
        refine ⟨h1, h2, fun x hx hxs => ?_⟩
        rcases List.mem_cons.mp hx with rfl | hx
        · exact absurd ha hxs
        · exact h3 x hx hxs
      · simp only [keep, ha, if_false]
        obtain ⟨h1, h2, h3⟩ := ih (a :: seen)
        refine ⟨List.nodup_cons.mpr ⟨fun hm => h2 a hm (List.mem_cons_self a seen), h1⟩, ?_, ?_⟩
        · intro x hx
          rcases List.mem_cons.mp hx with rfl | hx
          · exact ha
          · exact fun hs => h2 x hx (List.mem_cons_of_mem a hs)
        · intro x hx hxs
          rcases List.mem_cons.mp hx with rfl | hx
          · exact List.mem_cons_self x _
          · by_cases hxa : x = a
            · subst hxa; exact List.mem_cons_self x _
            · exact List.mem_cons_of_mem a (h3 x hx (fun hm => by
                rcases List.mem_cons.mp hm with h | h
                · exact hxa h
                · exact hxs h))

/-- P-CREWLAYOUT-02: every address is drawn at most once, and every address that occurs is drawn. -/
theorem keep_once (xs : List α) : (keep [] xs).Nodup ∧ ∀ x ∈ xs, x ∈ keep [] xs := by
  obtain ⟨h1, _, h3⟩ := keep_spec xs []
  exact ⟨h1, fun x hx => h3 x hx (List.not_mem_nil x)⟩

/-! ## Refused whole (P-CREWLAYOUT-04) -/

/-- `parseCrewModel` on a list of records: every one well formed and no id twice, else nothing. -/
def parseAll (valid : α → Bool) (xs : List α) : Option (List α) :=
  if xs.all valid = true ∧ xs.Nodup then some xs else none

/-- P-CREWLAYOUT-04: what is accepted is all well formed, with no id twice. -/
theorem parseAll_sound (valid : α → Bool) (xs ys : List α) (h : parseAll valid xs = some ys) :
    (∀ y ∈ ys, valid y = true) ∧ ys.Nodup := by
  unfold parseAll at h
  split at h
  · rename_i hc
    cases h
    exact ⟨fun y hy => List.all_eq_true.mp hc.1 y hy, hc.2⟩
  · cases h

/-- P-CREWLAYOUT-04: one malformed record and the whole model is refused. -/
theorem parseAll_bad (valid : α → Bool) (xs : List α) (x : α) (hx : x ∈ xs) (hb : valid x = false) :
    parseAll valid xs = none := by
  unfold parseAll
  have : ¬ (xs.all valid = true ∧ xs.Nodup) := by
    intro h
    have := List.all_eq_true.mp h.1 x hx
    simp [hb] at this
  exact if_neg this

/-- P-CREWLAYOUT-04: an id twice and the whole model is refused. -/
theorem parseAll_dup (valid : α → Bool) (xs : List α) (h : ¬ xs.Nodup) : parseAll valid xs = none := by
  unfold parseAll
  exact if_neg (fun hc => h hc.2)

/-! ## The plant modules (P-CREWLAYOUT-05) -/

/-! A plant module (crew plan C) is a straight box beside the spine: along it from x0 to x1, out from the
axis (along the module's normal) from pIn = F − D·h − c to pOut = F + c, F the floor radius of deck 1,
D decks of height h, c the hull. The room of deck d spans the whole length and width of the module and
r ∈ [F − d·h, F − (d−1)·h] (`rLo`, `rHi` above). A click on the module picks a room by deck: deck d's
pick range is its room, except that deck 1's reaches out to pOut and deck D's in to pIn (scene.js
`parcelOnPlant` clamps a hit on the hull to the nearest deck). Turning the box about the spine is not
modelled (trigonometry): the property tests map generated points back from 3D. -/

/-- P-CREWLAYOUT-05: every room of a module lies strictly inside its box, and the box clears the spine
axis when its decks and hull fit inside the floor radius (D·h + c < F). -/
theorem plant_room_in_box (F h D c d : Int) (hd1 : 1 ≤ d) (hdD : d ≤ D) (hh : 0 < h) (hc : 0 < c)
    (hfit : D * h + c < F) :
    0 < rIn F h D c ∧ rIn F h D c < rLo F h d ∧ rLo F h d < rHi F h d ∧ rHi F h d < rOut F c := by
  have hdh : d * h ≤ D * h := Int.mul_le_mul_of_nonneg_right hdD (Int.le_of_lt hh)
  have hd0 : 0 ≤ (d - 1) * h := Int.mul_nonneg (by omega) (Int.le_of_lt hh)
  have hsub := sub_one_mul d h
  unfold rLo rHi rIn rOut
  generalize d * h = x at *
  generalize D * h = y at *
  generalize (d - 1) * h = z at *
  omega

/-- P-CREWLAYOUT-05: two rooms of one module (different decks) do not overlap. -/
theorem plant_rooms_apart (F h d d' : Int) (hh : 0 < h) (hne : d ≠ d') :
    rHi F h d' ≤ rLo F h d ∨ rHi F h d ≤ rLo F h d' := by
  rcases Int.lt_or_gt_of_ne hne with hlt | hgt
  · exact Or.inl (deck_below F h d d' hh hlt)
  · exact Or.inr (deck_below F h d' d hh hgt)

/-- Deck d's pick range on a module of D decks. -/
def pickLo (F h D c d : Int) : Int := if d = D then rIn F h D c else rLo F h d
def pickHi (F h c d : Int) : Int := if d = 1 then rOut F c else rHi F h d

/-- P-CREWLAYOUT-05: the pick ranges tile the box: deck 1's starts at its outer face, deck D's ends at its
inner face, each ends where the next deck's starts, and each is a room's range or wider, never empty. -/
theorem plant_picks_tile (F h D c : Int) (hh : 0 < h) (hc : 0 < c) :
    pickHi F h c 1 = rOut F c ∧ pickLo F h D c D = rIn F h D c ∧
    (∀ d, 1 ≤ d → d < D → pickLo F h D c d = pickHi F h c (d + 1)) ∧
    (∀ d, 1 ≤ d → d ≤ D → pickLo F h D c d < pickHi F h c d ∧
      pickLo F h D c d ≤ rLo F h d ∧ rHi F h d ≤ pickHi F h c d) := by
  refine ⟨by simp [pickHi], by simp [pickLo], ?_, ?_⟩
  · intro d h1 hlt
    have hsub := sub_one_mul (d + 1) h
    have hne : d ≠ D := by omega
    have hne1 : d + 1 ≠ 1 := by omega
    simp only [pickLo, pickHi, hne, hne1, if_false]
    unfold rLo rHi
    have : (d + 1 - 1) * h = d * h := by rw [Int.add_sub_cancel]
    omega
  · intro d h1 hdD
    have hdh : d * h ≤ D * h := Int.mul_le_mul_of_nonneg_right hdD (Int.le_of_lt hh)
    have hd0 : 0 ≤ (d - 1) * h := Int.mul_nonneg (by omega) (Int.le_of_lt hh)
    have hsub := sub_one_mul d h
    unfold pickLo pickHi rLo rHi rIn rOut
    generalize d * h = x at *
    generalize D * h = y at *
    generalize (d - 1) * h = z at *
    split <;> split <;> omega

end CrewLayout

#print axioms CrewLayout.cell_in_shell
#print axioms CrewLayout.cells_apart
#print axioms CrewLayout.sections_tile
#print axioms CrewLayout.keep_once
#print axioms CrewLayout.parseAll_sound
#print axioms CrewLayout.parseAll_bad
#print axioms CrewLayout.parseAll_dup
#print axioms CrewLayout.plant_room_in_box
#print axioms CrewLayout.plant_rooms_apart
#print axioms CrewLayout.plant_picks_tile
