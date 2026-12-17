/-
The Rust Brain's read routes for the Mac app (port piece P1, D-V3-42). P-LOCALRS-01…04.

  brain-rs/server/src/http.rs   `handle` (routing, then the secret), `memory_limit`
  brain-rs/server/src/store.rs  `recent_memories` (`ORDER BY created_at DESC LIMIT k`),
                                `wiki_pages_by_category`
  brain-rs/src/isotime.rs       the offset written by `read_back`

A request is reduced to whether its path is a read route, whether its method is GET, and
whether its secret matched; a limit to Python's `int()` result (`none` when unreadable); a
memory page to `take k` of the stored list already in newest-first order. The behaviour over
time (writers, restarts, every request answered) is verification/tla/LocalReads.tla; the
property tests run the real code.
-/

namespace LocalReads

/-! ### P-LOCALRS-01 — routing first, then the secret -/

inductive Status where
  | ok | badRequest | unauthorized | notFound | methodNotAllowed
  deriving DecidableEq, Repr

/-- `handle`: unknown path → 404, wrong method → 405, wrong secret → 401, else the route's answer. -/
def answer (known isGet secretOk : Bool) (routeAnswer : Status) : Status :=
  if !known then .notFound
  else if !isGet then .methodNotAllowed
  else if !secretOk then .unauthorized
  else routeAnswer

/-- P-LOCALRS-01: an answer of 200 needs a known route, GET and the exact secret. -/
theorem ok_needs_secret (known isGet secretOk : Bool) (r : Status) :
    answer known isGet secretOk r = .ok → known = true ∧ isGet = true ∧ secretOk = true := by
  cases known <;> cases isGet <;> cases secretOk <;> simp [answer]

/-- P-LOCALRS-01: an unknown path is 404 whatever the secret; a known path with another method is 405. -/
theorem routing_before_secret (isGet secretOk : Bool) (r : Status) :
    answer false isGet secretOk r = .notFound ∧ answer true false secretOk r = .methodNotAllowed := by
  simp [answer]

/-- P-LOCALRS-01: a wrong secret never reaches the route, whatever it would have answered. -/
theorem wrong_secret_is_401 (r : Status) : answer true true false r = .unauthorized := by
  simp [answer]

/-! ### P-LOCALRS-02 — the memory page -/

def limitMax : Int := 200
def limitDefault : Int := 50

/-- `memory_limit`: Python's `int()` of the parameter (`none` when absent or unreadable → 50),
held to 1…200. -/
def clampLimit (parsed : Option Int) : Int :=
  max 1 (min (parsed.getD limitDefault) limitMax)

theorem limit_in_range (p : Option Int) : 1 ≤ clampLimit p ∧ clampLimit p ≤ 200 := by
  unfold clampLimit limitMax
  constructor
  · exact Int.le_max_left _ _
  · apply Int.max_le.mpr
    exact ⟨by decide, Int.min_le_right _ _⟩

theorem limit_monotone (a b : Int) (h : a ≤ b) : clampLimit (some a) ≤ clampLimit (some b) := by
  simp only [clampLimit, Option.getD_some, limitMax]
  omega

theorem unreadable_is_default : clampLimit none = 50 := by decide

/-- The page: the first `k` of the memories, already newest first. -/
def page (newestFirst : List α) (k : Int) : List α := newestFirst.take k.toNat

/-- P-LOCALRS-02: a page holds `min(k, n)` memories. -/
theorem page_length (xs : List α) (k : Int) : (page xs k).length = min k.toNat xs.length := by
  simp [page, List.length_take]

/-- P-LOCALRS-02: a smaller page is the start of a larger one. -/
theorem page_nests (xs : List α) (a b : Int) (h : a ≤ b) : page xs a <+: page xs b := by
  unfold page
  have hab : a.toNat ≤ b.toNat := by omega
  have : xs.take a.toNat = (xs.take b.toNat).take a.toNat := by
    rw [List.take_take, Nat.min_eq_left hab]
  rw [this]
  exact List.take_prefix _ _

/-- P-LOCALRS-02: a page keeps the newest-first order of what it was cut from. -/
theorem page_sorted (xs : List Nat) (k : Int) (h : xs.Pairwise (· ≥ ·)) : (page xs k).Pairwise (· ≥ ·) :=
  List.Pairwise.sublist (List.take_sublist _ _) h

/-! ### P-LOCALRS-03 — the wiki -/

structure Page where
  category : String
  title : String
  deriving DecidableEq, Repr

/-- `wiki_pages_by_category`: the pages whose category is the one asked for. -/
def byCategory (c : String) (ps : List Page) : List Page := ps.filter (fun p => p.category = c)

theorem by_category_only (c : String) (ps : List Page) : ∀ p ∈ byCategory c ps, p.category = c := by
  intro p hp
  simpa [byCategory] using (List.mem_filter.mp hp).2

theorem by_category_all (c : String) (ps : List Page) : ∀ p ∈ ps, p.category = c → p ∈ byCategory c ps := by
  intro p hp hc
  exact List.mem_filter.mpr ⟨hp, by simpa using hc⟩

/-- The route: a non-empty category not in the list is refused before any page is read. -/
def wikiAnswer (known : List String) (c : String) (ps : List Page) : Option (List Page) :=
  if c = "" then some ps else if c ∈ known then some (byCategory c ps) else none

theorem unknown_category_refused (known : List String) (c : String) (ps : List Page)
    (h1 : c ≠ "") (h2 : c ∉ known) : wikiAnswer known c ps = none := by
  simp [wikiAnswer, h1, h2]

/-- Categories readable by both engines. -/
def wikiCategories : List String :=
  ["nous", "concept", "place", "skill", "belief", "self_model", "learned", "research"]

/-- P-LOCALRS-03: research pages remain visible in the full and filtered views. -/
theorem research_pages_visible (ps : List Page) :
    wikiAnswer wikiCategories "" ps = some ps ∧
    wikiAnswer wikiCategories "research" ps = some (byCategory "research" ps) := by
  simp [wikiAnswer, wikiCategories]

/-! ### P-LOCALRS-04 — an offset written back as Python writes it -/

/-- `read_back` writes an offset of `s` seconds (0 ≤ s < 86400) as hours, minutes, seconds. -/
def split (s : Nat) : Nat × Nat × Nat := (s / 3600, s / 60 % 60, s % 60)

/-- P-LOCALRS-04: the three fields are in range and give back the same offset, so a field
that is not range-checked on the way in (`+05:60`) is written in range on the way out. -/
theorem split_round_trip (s : Nat) (h : s < 86400) :
    let (hh, mm, ss) := split s
    hh < 24 ∧ mm < 60 ∧ ss < 60 ∧ hh * 3600 + mm * 60 + ss = s := by
  simp only [split]
  refine ⟨by omega, Nat.mod_lt _ (by decide), Nat.mod_lt _ (by decide), by omega⟩

#print axioms ok_needs_secret
#print axioms routing_before_secret
#print axioms wrong_secret_is_401
#print axioms limit_in_range
#print axioms limit_monotone
#print axioms page_length
#print axioms page_nests
#print axioms page_sorted
#print axioms by_category_only
#print axioms by_category_all
#print axioms research_pages_visible
#print axioms unknown_category_refused
#print axioms split_round_trip

end LocalReads
