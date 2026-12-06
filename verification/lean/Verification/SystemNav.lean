/-
  P-SYSNAV-01..03 — the administration site's left menu lights the most specific matching entry
  (dashboard/src/lib/system-nav.ts `activeHref`). Model: entries with a match test `m` and a
  length `len`; `pick` keeps the longest matching entry.
-/
namespace SystemNav

def pick {α : Type} (m : α → Bool) (len : α → Nat) : List α → Option α
  | [] => none
  | x :: xs =>
    match pick m len xs with
    | none => if m x then some x else none
    | some y => if m x && decide (len x > len y) then some x else some y

theorem none_nomatch {α : Type} (m : α → Bool) (len : α → Nat) :
    ∀ (l : List α), pick m len l = none → ∀ w ∈ l, m w = false := by
  intro l
  induction l with
  | nil => intro _ w hw; simp at hw
  | cons a xs ih =>
    intro h w hw
    simp only [pick] at h
    cases hp : pick m len xs with
    | none =>
      rw [hp] at h
      by_cases ha : m a = true
      · simp [ha] at h
      · rcases List.mem_cons.mp hw with rfl | hws
        · simpa using ha
        · exact ih hp w hws
    | some z =>
      rw [hp] at h
      by_cases hc : (m a && decide (len a > len z)) = true
      · simp only [hc, if_true] at h; cases h
      · simp only [hc, Bool.false_eq_true, if_false] at h; cases h

/-- P-SYSNAV-01: the lit entry is listed and matches. -/
theorem pick_matches {α : Type} (m : α → Bool) (len : α → Nat) :
    ∀ (l : List α) (y : α), pick m len l = some y → m y = true ∧ y ∈ l := by
  intro l
  induction l with
  | nil => intro y h; simp [pick] at h
  | cons x xs ih =>
    intro y h
    simp only [pick] at h
    cases hp : pick m len xs with
    | none =>
      rw [hp] at h
      by_cases hx : m x = true
      · simp [hx] at h; subst h; exact ⟨hx, List.mem_cons_self ..⟩
      · simp [hx] at h
    | some z =>
      rw [hp] at h
      have ⟨hz, hzm⟩ := ih z hp
      by_cases hc : (m x && decide (len x > len z)) = true
      · simp only [hc, if_true, Option.some.injEq] at h; subst h
        simp at hc; exact ⟨hc.1, List.mem_cons_self ..⟩
      · simp only [hc, Bool.false_eq_true, if_false, Option.some.injEq] at h; subst h
        exact ⟨hz, List.mem_cons_of_mem _ hzm⟩

/-- P-SYSNAV-02: no matching entry is longer than the lit one. -/
theorem pick_longest {α : Type} (m : α → Bool) (len : α → Nat) :
    ∀ (l : List α) (y : α), pick m len l = some y → ∀ x ∈ l, m x = true → len x ≤ len y := by
  intro l
  induction l with
  | nil => intro y h; simp [pick] at h
  | cons a xs ih =>
    intro y h x hx hmx
    simp only [pick] at h
    cases hp : pick m len xs with
    | none =>
      rw [hp] at h
      by_cases ha : m a = true
      · simp [ha] at h; subst h
        rcases List.mem_cons.mp hx with rfl | hxs
        · exact Nat.le_refl _
        · -- nothing in xs matches when pick xs = none
          have : ∀ w ∈ xs, m w = false := none_nomatch m len xs hp
          rw [this x hxs] at hmx; contradiction
      · simp [ha] at h
    | some z =>
      rw [hp] at h
      have hzl := ih z hp
      by_cases hc : (m a && decide (len a > len z)) = true
      · simp only [hc, if_true, Option.some.injEq] at h; subst h
        simp at hc
        rcases List.mem_cons.mp hx with rfl | hxs
        · exact Nat.le_refl _
        · exact Nat.le_of_lt (Nat.lt_of_le_of_lt (hzl x hxs hmx) hc.2)
      · simp only [hc, Bool.false_eq_true, if_false, Option.some.injEq] at h; subst h
        rcases List.mem_cons.mp hx with rfl | hxs
        · simp [hmx] at hc; exact hc
        · exact hzl x hxs hmx

/-- P-SYSNAV-03: nothing is lit exactly when nothing matches. -/
theorem pick_none_iff {α : Type} (m : α → Bool) (len : α → Nat) (l : List α) :
    pick m len l = none ↔ ∀ w ∈ l, m w = false := by
  constructor
  · exact none_nomatch m len l
  · intro h
    cases hp : pick m len l with
    | none => rfl
    | some y =>
      have ⟨hy, hyl⟩ := pick_matches m len l y hp
      rw [h y hyl] at hy; contradiction

end SystemNav
