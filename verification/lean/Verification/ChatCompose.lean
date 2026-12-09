/-
The chat's opening line and links in the chat (D-APP-16, 2026-12-08). Models
apps/nous-mac/Sources/NousMac/ChatCompose.swift (`greeting`, `link`, `appended`, `linked`).
P-CHATHOME-01: the greeting word is Morning for hours 5-11, Afternoon for 12-17, Evening otherwise.
P-CHATLINK-01: an address the "Add a link" box accepts is a web address within the length limit, the
typed text (trimmed) or `https://` in front of it; taking it again changes nothing; added to a draft,
the draft stays in front and the link is the end.
P-CHATLINK-02: making stretches of a message links never changes its characters, and every link goes
to a web address — whatever stretches the detector reports.
What a web address is (`good`), trimming and the `http(s)://` test are parameters: the theorems hold
for any of them. The Mac's link detector is outside the model (V-9.3); `linked` takes any list of
found stretches. Nothing is bounded.
-/
namespace ChatCompose

-- ── P-CHATHOME-01 ──────────────────────────────────────────────────────────────

inductive Word
  | morning | afternoon | evening
  deriving DecidableEq, Repr

/-- `ChatCompose.greeting(hour:)`. -/
def greeting (h : Int) : Word :=
  if 5 ≤ h ∧ h < 12 then .morning else if 12 ≤ h ∧ h < 18 then .afternoon else .evening

theorem greeting_morning (h : Int) : greeting h = .morning ↔ (5 ≤ h ∧ h ≤ 11) := by
  unfold greeting
  by_cases h1 : 5 ≤ h ∧ h < 12
  · rw [if_pos h1]; exact ⟨fun _ => (by omega), fun _ => rfl⟩
  · rw [if_neg h1]
    by_cases h2 : 12 ≤ h ∧ h < 18
    · rw [if_pos h2]; exact ⟨fun e => (by cases e), fun _ => (by exfalso; omega)⟩
    · rw [if_neg h2]; exact ⟨fun e => (by cases e), fun _ => (by exfalso; omega)⟩

theorem greeting_afternoon (h : Int) : greeting h = .afternoon ↔ (12 ≤ h ∧ h ≤ 17) := by
  unfold greeting
  by_cases h1 : 5 ≤ h ∧ h < 12
  · rw [if_pos h1]; exact ⟨fun e => (by cases e), fun _ => (by exfalso; omega)⟩
  · rw [if_neg h1]
    by_cases h2 : 12 ≤ h ∧ h < 18
    · rw [if_pos h2]; exact ⟨fun _ => (by omega), fun _ => rfl⟩
    · rw [if_neg h2]; exact ⟨fun e => (by cases e), fun _ => (by exfalso; omega)⟩

theorem greeting_evening (h : Int) : greeting h = .evening ↔ (h < 5 ∨ 18 ≤ h) := by
  unfold greeting
  by_cases h1 : 5 ≤ h ∧ h < 12
  · rw [if_pos h1]; exact ⟨fun e => (by cases e), fun _ => (by exfalso; omega)⟩
  · rw [if_neg h1]
    by_cases h2 : 12 ≤ h ∧ h < 18
    · rw [if_pos h2]; exact ⟨fun e => (by cases e), fun _ => (by exfalso; omega)⟩
    · rw [if_neg h2]; exact ⟨fun _ => (by omega), fun _ => rfl⟩

-- ── P-CHATLINK-01 ──────────────────────────────────────────────────────────────

section Link
variable (trim : List Char → List Char) (hasStart good : List Char → Bool) (https : List Char) (max : Nat)

/-- `ChatCompose.link`: the trimmed text, with `https://` in front when it has neither start; kept
only when it is within the limit and a web address. -/
def link (raw : List Char) : Option (List Char) :=
  let t := trim raw
  if t.isEmpty then none
  else
    let a := if hasStart t then t else https ++ t
    if a.length ≤ max ∧ good a = true then some a else none

/-- What is accepted is a web address within the limit: the typed text, or `https://` before it. -/
theorem link_accepted (raw a : List Char) (h : link trim hasStart good https max raw = some a) :
    good a = true ∧ a.length ≤ max ∧
      (hasStart (trim raw) = true → a = trim raw) ∧
      (hasStart (trim raw) = false → a = https ++ trim raw) := by
  unfold link at h
  cases hE : (trim raw).isEmpty with
  | true => simp [hE] at h
  | false =>
    cases hS : hasStart (trim raw) with
    | true =>
      simp only [hE, hS, Bool.false_eq_true, if_true, if_false] at h
      by_cases hg : (trim raw).length ≤ max ∧ good (trim raw) = true
      · rw [if_pos hg] at h
        have e : trim raw = a := Option.some.inj h
        subst e
        exact ⟨hg.2, hg.1, fun _ => rfl, fun hf => (by cases hf)⟩
      · rw [if_neg hg] at h; cases h
    | false =>
      simp only [hE, hS, Bool.false_eq_true, if_true, if_false] at h
      by_cases hg : (https ++ trim raw).length ≤ max ∧ good (https ++ trim raw) = true
      · rw [if_pos hg] at h
        have e : https ++ trim raw = a := Option.some.inj h
        subst e
        exact ⟨hg.2, hg.1, fun ht => (by cases ht), fun _ => rfl⟩
      · rw [if_neg hg] at h; cases h

/-- Taking an accepted address again changes nothing, for any `good` whose addresses have a start,
no spaces around them and at least one character (as `isWebAddress` has). -/
theorem link_stable
    (hstart : ∀ a, good a = true → hasStart a = true)
    (htrim : ∀ a, good a = true → trim a = a)
    (hne : ∀ a, good a = true → a.isEmpty = false)
    (raw a : List Char) (h : link trim hasStart good https max raw = some a) :
    link trim hasStart good https max a = some a := by
  obtain ⟨hg, hl, _, _⟩ := link_accepted trim hasStart good https max raw a h
  unfold link
  simp [htrim a hg, hne a hg, hstart a hg, hl, hg]

end Link

/-- `ChatCompose.appended`: straight after the draft when it is empty or ends in a blank, else after
one space. -/
def appended (draft link : List Char) (endsBlank : Bool) : List Char :=
  if draft.isEmpty || endsBlank then draft ++ link else draft ++ ' ' :: link

theorem appended_keeps_draft (draft link : List Char) (b : Bool) : draft <+: appended draft link b := by
  unfold appended
  split
  · exact List.prefix_append _ _
  · exact List.prefix_append _ _

theorem appended_ends_with_link (draft link : List Char) (b : Bool) : link <:+ appended draft link b := by
  unfold appended
  split
  · exact List.suffix_append _ _
  · exact ⟨draft ++ [' '], by simp⟩

-- ── P-CHATLINK-02 ──────────────────────────────────────────────────────────────

section Linked
variable {α : Type}

/-- Give the characters at places `s ≤ i < s + n` the link `a`; `i` is the first character's place. -/
def markFrom : List (Char × Option α) → Nat → Nat → Nat → α → List (Char × Option α)
  | [], _, _, _, _ => []
  | (c, l) :: rest, i, s, n, a => (c, if s ≤ i ∧ i < s + n then some a else l) :: markFrom rest (i + 1) s n a

theorem markFrom_chars (xs : List (Char × Option α)) (i s n : Nat) (a : α) :
    (markFrom xs i s n a).map Prod.fst = xs.map Prod.fst := by
  induction xs generalizing i with
  | nil => rfl
  | cons x rest ih => obtain ⟨c, l⟩ := x; simp [markFrom, ih]

theorem markFrom_links (P : α → Prop) (xs : List (Char × Option α)) (i s n : Nat) (a : α) (ha : P a)
    (hx : ∀ p ∈ xs, ∀ b, p.2 = some b → P b) :
    ∀ p ∈ markFrom xs i s n a, ∀ b, p.2 = some b → P b := by
  induction xs generalizing i with
  | nil => intro p hp; cases hp
  | cons x rest ih =>
    obtain ⟨c, l⟩ := x
    intro p hp b hb
    simp only [markFrom, List.mem_cons] at hp
    rcases hp with rfl | hp
    · by_cases hin : s ≤ i ∧ i < s + n
      · simp only [if_pos hin] at hb; cases hb; exact ha
      · simp only [if_neg hin] at hb; exact hx (c, l) (List.mem_cons_self _ _) b hb
    · exact ih (i + 1) (fun q hq => hx q (List.mem_cons_of_mem _ hq)) p hp b hb

/-- One found stretch: made a link only when it goes to a web address. -/
def step (good : α → Bool) (shown : List (Char × Option α)) (f : Nat × Nat × α) : List (Char × Option α) :=
  if good f.2.2 = true then markFrom shown 0 f.1 f.2.1 f.2.2 else shown

/-- `ChatCompose.linked(_:found:)`. -/
def linked (good : α → Bool) (text : List Char) (found : List (Nat × Nat × α)) : List (Char × Option α) :=
  found.foldl (step good) (text.map (fun c => (c, none)))

theorem foldl_chars (good : α → Bool) (found : List (Nat × Nat × α)) (shown : List (Char × Option α)) :
    (found.foldl (step good) shown).map Prod.fst = shown.map Prod.fst := by
  induction found generalizing shown with
  | nil => rfl
  | cons f rest ih =>
    rw [List.foldl_cons, ih]
    unfold step
    split
    · exact markFrom_chars _ _ _ _ _
    · rfl

theorem foldl_links (good : α → Bool) (found : List (Nat × Nat × α)) (shown : List (Char × Option α))
    (hx : ∀ p ∈ shown, ∀ b, p.2 = some b → good b = true) :
    ∀ p ∈ found.foldl (step good) shown, ∀ b, p.2 = some b → good b = true := by
  induction found generalizing shown with
  | nil => exact hx
  | cons f rest ih =>
    rw [List.foldl_cons]
    apply ih
    unfold step
    by_cases hg : good f.2.2 = true
    · rw [if_pos hg]; exact markFrom_links (fun b => good b = true) shown 0 f.1 f.2.1 f.2.2 hg hx
    · rw [if_neg hg]; exact hx

/-- P-CHATLINK-02: the text shown is the message's text, whatever was found. -/
theorem linked_chars (good : α → Bool) (text : List Char) (found : List (Nat × Nat × α)) :
    (linked good text found).map Prod.fst = text := by
  unfold linked
  rw [foldl_chars]
  simp [List.map_map, Function.comp_def]

/-- P-CHATLINK-02: every link shown goes to a web address. -/
theorem linked_links_good (good : α → Bool) (text : List Char) (found : List (Nat × Nat × α)) :
    ∀ p ∈ linked good text found, ∀ b, p.2 = some b → good b = true := by
  unfold linked
  apply foldl_links
  intro p hp b hb
  obtain ⟨c, _, rfl⟩ := List.mem_map.mp hp
  cases hb

end Linked

#print axioms greeting_morning
#print axioms greeting_afternoon
#print axioms greeting_evening
#print axioms link_accepted
#print axioms link_stable
#print axioms appended_keeps_draft
#print axioms appended_ends_with_link
#print axioms linked_chars
#print axioms linked_links_good

end ChatCompose
