/-
NOUS.md and skill files (2026-12-02, D-MIND-12). docs/superpowers/specs/2026-12-02-nous-md-and-skills-design.md

  brain-rs/src/skills.rs        `compose`, `valid_name`, `parse_skill` (name rule), `skill_result`
  brain-rs/server/src/home.rs   `load_home` (only paths inside the home)

Text is modelled as lists of characters and the home as its parts; the property tests run the real code.
-/

namespace NousHome

/-- What the home gives the prompt: NOUS.md (already stripped) and the skills' (name, description). -/
structure Home where
  nousMd : List Char
  skills : List (List Char × List Char)

def Home.empty (h : Home) : Bool := h.nousMd.isEmpty && h.skills.isEmpty

/-- `compose`: the frozen prompt, then (only with a home) the layer. -/
def compose (prompt layer : List Char) (h : Home) : List Char :=
  if h.empty then prompt else prompt ++ ['\n', '\n'] ++ layer

/-- P-NOUSMD-01: no home, the prompt is exactly the frozen one. -/
theorem nousmd_01_identical (prompt layer : List Char) (h : Home) (e : h.empty = true) :
    compose prompt layer h = prompt := by
  simp [compose, e]

/-- P-NOUSMD-02: with a home, the frozen prompt comes first, untouched. -/
theorem nousmd_02_prefix (prompt layer : List Char) (h : Home) :
    prompt <+: compose prompt layer h := by
  unfold compose
  split
  · exact List.prefix_refl prompt
  · exact ⟨['\n', '\n'] ++ layer, by simp⟩

/-- P-NOUSMD-02: the skill lines are names and descriptions only — a body is not an input of the layer. -/
def skillLines (h : Home) : List (List Char) := h.skills.map (fun (n, d) => n ++ [':', ' '] ++ d)

theorem nousmd_02_lines_count (h : Home) : (skillLines h).length = h.skills.length := by
  simp [skillLines]

/-- `valid_name`: `[a-z0-9][a-z0-9-]{0,63}`. -/
def nameChar (c : Char) : Bool := ('a' ≤ c && c ≤ 'z') || ('0' ≤ c && c ≤ '9') || c = '-'
def firstChar (c : Char) : Bool := ('a' ≤ c && c ≤ 'z') || ('0' ≤ c && c ≤ '9')

def validName : List Char → Bool
  | [] => false
  | c :: cs => firstChar c && cs.all nameChar && cs.length ≤ 63

/-- P-SKILLFILE-03: a valid name holds no '/' and no '.', so it cannot leave the skills folder. -/
theorem skillfile_03_no_path (n : List Char) (h : validName n = true) : '/' ∉ n ∧ '.' ∉ n := by
  match n, h with
  | c :: cs, h =>
    simp [validName] at h
    obtain ⟨⟨hf, hall⟩, _⟩ := h
    constructor
    · intro hm
      simp at hm
      rcases hm with rfl | hm
      · simp [firstChar] at hf
      · have := hall _ hm; simp [nameChar] at this
    · intro hm
      simp at hm
      rcases hm with rfl | hm
      · simp [firstChar] at hf
      · have := hall _ hm; simp [nameChar] at this

/-- P-SKILLFILE-01: an empty name is never valid. -/
theorem skillfile_01_nonempty : validName [] = false := rfl

/-- `skill_result`: a body only for a name found at start. -/
def skillResult (found : List (List Char × List Char)) (ask : List Char) : Option (List Char) :=
  (found.find? (fun s => s.1 == ask)).map Prod.snd

/-- P-SKILLFILE-02: any answer is the body of the skill named in the call. -/
theorem skillfile_02_only_by_name (found : List (List Char × List Char)) (ask body : List Char)
    (h : skillResult found ask = some body) : ∃ s ∈ found, s.1 = ask ∧ s.2 = body := by
  unfold skillResult at h
  cases hf : found.find? (fun s => s.1 == ask) with
  | none => simp [hf] at h
  | some s =>
    simp [hf] at h
    refine ⟨s, List.mem_of_find?_eq_some hf, ?_, h⟩
    have := List.find?_some hf
    simpa using this

end NousHome
