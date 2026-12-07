/-
P-CHATLIB-01..03: the chat's memory search, skill library and connector status (D-MIND-16).
Models brain/src/noesis_brain/tools/own.py and brain-rs/server/src/own_tools.rs. Whether a skill's
fields are valid, and how many query words a memory holds, are given.
-/
namespace ChatLibrary

/-! ## The skill library (P-CHATLIB-02) -/

structure Skill where
  name : String
  body : String
deriving DecidableEq

def has (lib : List Skill) (name : String) : Bool := lib.any (fun s => s.name == name)

/-- `my_skill_learn`: taken exactly when valid, new and there is room. -/
def learn (cap : Nat) (lib : List Skill) (s : Skill) (valid : Bool) : List Skill :=
  if valid && !has lib s.name && lib.length < cap then lib ++ [s] else lib

/-- P-CHATLIB-02: nothing kept is ever replaced or removed. -/
theorem learn_keeps (cap lib s v) : lib <+: learn cap lib s v := by
  unfold learn
  split
  · exact List.prefix_append _ _
  · exact List.prefix_refl _

/-- P-CHATLIB-02: the library never passes its cap. -/
theorem learn_bounded (cap lib s v) (h : lib.length ≤ cap) : (learn cap lib s v).length ≤ cap := by
  unfold learn
  split
  · rename_i hc
    simp only [Bool.and_eq_true, decide_eq_true_eq] at hc
    simp; omega
  · exact h

/-- P-CHATLIB-02: names stay unique. -/
theorem learn_unique (cap lib s v) (h : (lib.map Skill.name).Nodup) :
    ((learn cap lib s v).map Skill.name).Nodup := by
  unfold learn
  split
  · rename_i hc
    simp only [Bool.and_eq_true, Bool.not_eq_true', decide_eq_true_eq] at hc
    have hnew : ∀ x ∈ lib, x.name ≠ s.name := by
      intro x hx heq
      have : has lib s.name = true := List.any_eq_true.mpr ⟨x, hx, by simp [heq]⟩
      rw [hc.1.2] at this
      cases this
    simp only [List.map_append, List.map_cons, List.map_nil]
    unfold List.Nodup
    rw [List.pairwise_append]
    refine ⟨h, by simp, ?_⟩
    intro a ha b hb heq
    simp at hb
    obtain ⟨x, hx, hxa⟩ := List.mem_map.mp ha
    exact hnew x hx (hxa.trans (heq.trans hb))
  · exact h

/-- P-CHATLIB-02: an invalid learn changes nothing. -/
theorem invalid_changes_nothing (cap lib s) : learn cap lib s false = lib := by
  simp [learn]

/-! ## Memory search (P-CHATLIB-01) -/

/-- Those holding a word, most words first (a stable sort of the newest-first list), cut to `limit`. -/
def search {α} (score : α → Nat) (limit : Nat) (newestFirst : List α) : List α :=
  ((newestFirst.filter (fun m => 0 < score m)).mergeSort (fun a b => score b ≤ score a)).take limit

theorem search_bounded {α} (score : α → Nat) (limit ms) : (search score limit ms).length ≤ limit := by
  simp [search, List.length_take]; omega

theorem search_only_matches {α} (score : α → Nat) (limit ms) :
    ∀ m ∈ search score limit ms, m ∈ ms ∧ 0 < score m := by
  intro m hm
  have h1 := List.mem_of_mem_take hm
  have h2 := List.mem_mergeSort.mp h1
  simpa using List.mem_filter.mp h2

/-! ## Connector status (P-CHATLIB-03) -/

/-- What is told of each configured server: its name, and whether this Brain is running it
    (`up`; the Python Brain starts none, so it is false for every name there). -/
def status (up : String → Bool) (names : List String) : List (String × Bool) := names.map (fun n => (n, up n))

theorem status_names_only (up) (names) :
    (status up names).map Prod.fst = names ∧ ∀ x ∈ status up names, x.2 = up x.1 := by
  constructor
  · simp [status, Function.comp_def]
  · intro x hx
    simp only [status, List.mem_map] at hx
    obtain ⟨_, _, rfl⟩ := hx
    rfl

#print axioms learn_keeps
#print axioms learn_bounded
#print axioms learn_unique
#print axioms invalid_changes_nothing
#print axioms search_bounded
#print axioms search_only_matches
#print axioms status_names_only

end ChatLibrary
