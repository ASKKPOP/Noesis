/-
The portal's Download page (2026-12-03). P-APPDL-01.

  dashboard/src/lib/nous-app-release.ts  `pickLatestApp`

A release is modelled by whether it may be offered (published, an app tag, the app's zip on github.com —
`ok`) and its version as a number (`v`; the code compares MAJOR.MINOR.PATCH by number, which the property
tests check). The property tests run the real TypeScript on generated release lists.
-/

namespace AppDownload

structure Rel where
  ok : Bool
  v : Nat

/-- Walk the list keeping the newest release that may be offered; a later one replaces it only if newer. -/
def pick : List Rel → Option Rel → Option Rel
  | [], best => best
  | r :: rs, best =>
    if r.ok then
      match best with
      | none => pick rs (some r)
      | some b => pick rs (if b.v < r.v then some r else some b)
    else pick rs best

def latest (rs : List Rel) : Option Rel := pick rs none

/-- What `pick` keeps is always a release that may be offered, from the list or the one carried in. -/
theorem pick_from (rs : List Rel) (best : Option Rel) (r : Rel) (h : pick rs best = some r) :
    (r ∈ rs ∧ r.ok = true) ∨ best = some r := by
  induction rs generalizing best with
  | nil => exact Or.inr h
  | cons x xs ih =>
    simp only [pick] at h
    split at h
    · rename_i hx
      split at h
      · rcases ih _ h with ⟨m, o⟩ | e
        · exact Or.inl ⟨List.mem_cons_of_mem _ m, o⟩
        · injection e with e; subst e; exact Or.inl ⟨List.mem_cons_self _ _, hx⟩
      · rename_i b _
        rcases ih _ h with ⟨m, o⟩ | e
        · exact Or.inl ⟨List.mem_cons_of_mem _ m, o⟩
        · split at e
          · injection e with e; subst e; exact Or.inl ⟨List.mem_cons_self _ _, hx⟩
          · exact Or.inr e
    · rcases ih _ h with ⟨m, o⟩ | e
      · exact Or.inl ⟨List.mem_cons_of_mem _ m, o⟩
      · exact Or.inr e

/-- P-APPDL-01: the release offered is one that may be offered. -/
theorem appdl_01_offered_ok (rs : List Rel) (r : Rel) (h : latest rs = some r) : r ∈ rs ∧ r.ok = true := by
  rcases pick_from rs none r h with h | h
  · exact h
  · cases h

/-- What `pick` keeps is never older than what it was given. -/
theorem pick_ge_best (rs : List Rel) (b r : Rel) (h : pick rs (some b) = some r) : b.v ≤ r.v := by
  induction rs generalizing b with
  | nil => simp [pick] at h; subst h; exact Nat.le_refl _
  | cons x xs ih =>
    simp only [pick] at h
    split at h
    · split at h
      · exact Nat.le_trans (Nat.le_of_lt (by assumption)) (ih _ h)
      · exact ih _ h
    · exact ih _ h

/-- … and never older than any release in the list that may be offered. -/
theorem pick_ge (rs : List Rel) (best : Option Rel) (r : Rel) (h : pick rs best = some r) :
    ∀ x ∈ rs, x.ok = true → x.v ≤ r.v := by
  induction rs generalizing best with
  | nil => intro x hx; cases hx
  | cons y ys ih =>
    intro x hx ox
    simp only [pick] at h
    rcases List.mem_cons.mp hx with rfl | hx
    · simp only [ox, if_true] at h
      split at h
      · exact pick_ge_best _ _ _ h
      · split at h
        · exact pick_ge_best _ _ _ h
        · rename_i b _ hlt
          exact Nat.le_trans (Nat.le_of_not_lt hlt) (pick_ge_best _ _ _ h)
    · split at h
      · split at h <;> exact ih _ h x hx ox
      · exact ih _ h x hx ox

/-- P-APPDL-01: no release that may be offered is newer than the one offered. -/
theorem appdl_01_newest (rs : List Rel) (r : Rel) (h : latest rs = some r) :
    ∀ x ∈ rs, x.ok = true → x.v ≤ r.v :=
  pick_ge rs none r h

/-- P-APPDL-01: when some release may be offered, one is. -/
theorem pick_some (rs : List Rel) (b : Rel) : (pick rs (some b)).isSome := by
  induction rs generalizing b with
  | nil => rfl
  | cons x xs ih =>
    simp only [pick]
    split
    · split <;> exact ih _
    · exact ih _

theorem appdl_01_offers_one (rs : List Rel) (x : Rel) (hx : x ∈ rs) (ox : x.ok = true) : (latest rs).isSome := by
  unfold latest
  induction rs with
  | nil => cases hx
  | cons y ys ih =>
    simp only [pick]
    by_cases oy : y.ok = true
    · simp only [oy, if_true]; exact pick_some _ _
    · simp only [oy]
      rcases List.mem_cons.mp hx with rfl | hx
      · exact absurd ox oy
      · exact ih hx

/-- `compareVersions`: MAJOR, then MINOR, then PATCH, each by number. -/
def cmp (a b : Nat × Nat × Nat) : Int :=
  if a.1 ≠ b.1 then (a.1 : Int) - b.1 else if a.2.1 ≠ b.2.1 then (a.2.1 : Int) - b.2.1 else (a.2.2 : Int) - b.2.2

/-- P-APPDL-02: swapping the two versions flips the answer … -/
theorem appdl_02_antisymm (a b : Nat × Nat × Nat) : cmp a b = - cmp b a := by
  unfold cmp
  by_cases h1 : a.1 = b.1 <;> by_cases h2 : a.2.1 = b.2.1 <;> simp_all <;> omega

/-- … and two versions compare equal only when they are the same version. -/
theorem appdl_02_eq (a b : Nat × Nat × Nat) (h : cmp a b = 0) : a = b := by
  obtain ⟨a1, a2, a3⟩ := a
  obtain ⟨b1, b2, b3⟩ := b
  unfold cmp at h
  by_cases h1 : a1 = b1 <;> by_cases h2 : a2 = b2 <;> simp_all <;> omega

/-- P-APPDL-02: 1.10.0 is newer than 1.9.0 (numbers, not text). -/
theorem appdl_02_numeric : cmp (1, 10, 0) (1, 9, 0) > 0 := by decide

/-- The checksum shown: GitHub's own digest of the file, else the one in the release notes. -/
def shown (digest notes : Option Nat) : Option Nat := digest.orElse (fun _ => notes)

/-- P-APPDL-02: GitHub's digest wins whatever the notes say. -/
theorem appdl_02_digest_first (d : Nat) (notes : Option Nat) : shown (some d) notes = some d := rfl

/-- P-APPDL-02: the notes are used only when GitHub gives no digest. -/
theorem appdl_02_notes_fallback (notes : Option Nat) : shown none notes = notes := rfl

end AppDownload
