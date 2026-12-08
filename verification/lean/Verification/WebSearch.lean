/-
P-WEBSEARCH-01: what web_search's engine step keeps of the engines' answer (2026-12-07).
Models brain/src/noesis_brain/aau/discovery.py `_web_links` and `_ddg_search`: an engine answer is a list of
hits; a hit is a link (its scheme after urlsplit, its host if any, its text) or anything else (no link, a link
that is not text, not a mapping, or a link urlsplit refuses). The step keeps the links with scheme http or
https and a host, in the engines' order; a failed search keeps nothing.
-/
namespace WebSearch

inductive Hit where
  | link (scheme : String) (host : Option String) (href : String)
  | other
  deriving DecidableEq, Repr

/-- A link a fetch can follow. -/
def followable : Hit → Bool
  | .link s h _ => (s == "http" || s == "https") && h.isSome
  | .other => false

def href : Hit → String
  | .link _ _ r => r
  | .other => ""

/-- The hits kept, in the engines' order. -/
def kept (hits : List Hit) : List Hit := hits.filter followable

/-- The step's result: `none` is a failed search (an error, a timeout, no results). -/
def search : Option (List Hit) → List String
  | none => []
  | some hits => (kept hits).map href

/-- Kept hits keep the engines' order (a sublist of the answer). -/
theorem kept_sublist (hits : List Hit) : (kept hits).Sublist hits := List.filter_sublist hits

/-- A hit is kept exactly when the engines sent it and a fetch can follow it. -/
theorem mem_kept (hits : List Hit) (x : Hit) : x ∈ kept hits ↔ x ∈ hits ∧ followable x = true := by
  simp [kept, List.mem_filter]

/-- Every kept hit is an http or https link with a host. -/
theorem kept_http_host (hits : List Hit) (x : Hit) (hx : x ∈ kept hits) :
    ∃ s h r, x = .link s h r ∧ (s = "http" ∨ s = "https") ∧ h.isSome = true := by
  have hf := ((mem_kept hits x).mp hx).2
  cases x with
  | other => simp [followable] at hf
  | link s h r =>
    simp only [followable, Bool.and_eq_true, Bool.or_eq_true, beq_iff_eq] at hf
    exact ⟨s, h, r, rfl, hf.1, hf.2⟩

/-- A relative link (no scheme, as Brave's and Yandex's "/go/v1/…") is never kept. -/
theorem relative_dropped (h : Option String) (r : String) (hits : List Hit) : Hit.link "" h r ∉ kept hits := by
  simp [kept, List.mem_filter, followable]

/-- A link with no host is never kept. -/
theorem hostless_dropped (s r : String) (hits : List Hit) : Hit.link s none r ∉ kept hits := by
  simp [kept, List.mem_filter, followable]

/-- A failed search gives no links. -/
theorem failed_empty : search none = [] := rfl

/-- The links returned are the kept hits' links, one each, in order. -/
theorem search_length (hits : List Hit) : (search (some hits)).length = (kept hits).length := by
  simp [search]

end WebSearch
