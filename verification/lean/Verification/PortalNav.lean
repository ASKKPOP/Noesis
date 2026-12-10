/-
Model of dashboard/src/lib/portal-nav.ts (isUnder, isPublicPath, matchLongest), 2026-12-09
(D-SITE-03, the Portal redesign). A path is modelled as its list of segments, so "lies under a
prefix on a segment boundary" is "the prefix's segments are a prefix of the path's segments".
P-NAV-01: a path is public exactly when it lies under a public prefix.
P-NAV-02: matchLongest returns a matching rule of greatest length, none when nothing matches,
and with distinct prefixes the longest match is unique. Nothing is bounded.
-/
namespace PortalNav

abbrev Path := List String

/-- isUnder: the path is the prefix or lies under it. -/
def isUnder (path pre : Path) : Bool := pre.isPrefixOf path

/-- isPublicPath over the public prefixes. -/
def isPublic (pubs : List Path) (path : Path) : Bool := pubs.any (isUnder path)

theorem public_iff (pubs : List Path) (path : Path) :
    isPublic pubs path = true ↔ ∃ p ∈ pubs, p <+: path := by
  simp [isPublic, isUnder, List.isPrefixOf_iff_prefix]

theorem under_public_is_public (pubs : List Path) (p rest : Path) (h : p ∈ pubs) :
    isPublic pubs (p ++ rest) = true :=
  (public_iff pubs _).2 ⟨p, h, List.prefix_append p rest⟩

theorem not_under_not_public (pubs : List Path) (path : Path) (h : ∀ p ∈ pubs, ¬ p <+: path) :
    isPublic pubs path = false := by
  cases hb : isPublic pubs path with
  | false => rfl
  | true =>
    obtain ⟨p, hp, hpre⟩ := (public_iff pubs path).1 hb
    exact absurd hpre (h p hp)

structure Rule where
  pre : Path
  exact : Bool
  value : Nat

def hits (path : Path) (r : Rule) : Bool := if r.exact then r.pre == path else isUnder path r.pre

/-- matchLongest: scan the rules, keep a hit only when it is strictly longer than the best so far. -/
def step (path : Path) (best : Option Rule) (r : Rule) : Option Rule :=
  if hits path r then
    match best with
    | none => some r
    | some b => if b.pre.length < r.pre.length then some r else some b
  else best

def matchLongest (path : Path) (rules : List Rule) : Option Rule := rules.foldl (step path) none

/-- Invariant of the scan: the best so far is a hit from the rules seen, and no seen hit is longer. -/
def Good (path : Path) (seen : List Rule) (best : Option Rule) : Prop :=
  match best with
  | none => ∀ r ∈ seen, hits path r = false
  | some b => b ∈ seen ∧ hits path b = true ∧ ∀ r ∈ seen, hits path r = true → r.pre.length ≤ b.pre.length

theorem step_good (path : Path) (seen : List Rule) (best : Option Rule) (r : Rule)
    (h : Good path seen best) : Good path (seen ++ [r]) (step path best r) := by
  unfold step
  by_cases hr : hits path r = true
  · simp only [hr, if_true]
    cases best with
    | none =>
      refine ⟨by simp, hr, ?_⟩
      intro x hx hxh
      rcases List.mem_append.1 hx with hx | hx
      · simp [Good] at h; exact absurd hxh (by simp [h x hx])
      · simp at hx; subst hx; exact Nat.le_refl _
    | some b =>
      obtain ⟨hb, hbh, hmax⟩ := h
      by_cases hlt : b.pre.length < r.pre.length
      · simp only [hlt, if_true]
        refine ⟨by simp, hr, ?_⟩
        intro x hx hxh
        rcases List.mem_append.1 hx with hx | hx
        · exact Nat.le_of_lt (Nat.lt_of_le_of_lt (hmax x hx hxh) hlt)
        · simp at hx; subst hx; exact Nat.le_refl _
      · simp only [hlt, if_false]
        refine ⟨List.mem_append_left _ hb, hbh, ?_⟩
        intro x hx hxh
        rcases List.mem_append.1 hx with hx | hx
        · exact hmax x hx hxh
        · simp at hx; subst hx; exact Nat.le_of_not_lt hlt
  · have hf : hits path r = false := by simpa using hr
    simp only [hf]
    cases best with
    | none =>
      intro x hx
      rcases List.mem_append.1 hx with hx | hx
      · exact h x hx
      · simp at hx; subst hx; exact hf
    | some b =>
      obtain ⟨hb, hbh, hmax⟩ := h
      refine ⟨List.mem_append_left _ hb, hbh, ?_⟩
      intro x hx hxh
      rcases List.mem_append.1 hx with hx | hx
      · exact hmax x hx hxh
      · simp at hx; subst hx; simp [hf] at hxh

theorem fold_good (path : Path) (rules seen : List Rule) (best : Option Rule)
    (h : Good path seen best) : Good path (seen ++ rules) (rules.foldl (step path) best) := by
  induction rules generalizing seen best with
  | nil => simpa using h
  | cons r rs ih =>
    simp only [List.foldl_cons]
    have := ih (seen ++ [r]) (step path best r) (step_good path seen best r h)
    simpa using this

/-- P-NAV-02: the result is a matching rule no shorter than any other match; none when nothing matches. -/
theorem match_longest_correct (path : Path) (rules : List Rule) :
    Good path rules (matchLongest path rules) := by
  have := fold_good path rules [] none (by simp [Good])
  simpa [matchLongest] using this

/-- Two prefixes of one path with the same length are the same prefix. -/
theorem prefix_unique {a b path : Path} (ha : a <+: path) (hb : b <+: path)
    (hl : a.length = b.length) : a = b := by
  rcases List.prefix_of_prefix_length_le ha hb (Nat.le_of_eq hl) with h
  exact List.IsPrefix.eq_of_length h hl

/-- With distinct prefixes, the longest match is unique: two non-exact hits of equal length are one rule's prefix. -/
theorem longest_unique (path : Path) (r s : Rule) (hr : isUnder path r.pre = true)
    (hs : isUnder path s.pre = true) (hl : r.pre.length = s.pre.length) : r.pre = s.pre := by
  simp [isUnder, List.isPrefixOf_iff_prefix] at hr hs
  exact prefix_unique hr hs hl

end PortalNav
