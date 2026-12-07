/-
NOUS.md and skill files in the running Rust Brain (2026-12-07, D-MIND-12).
docs/superpowers/specs/2026-12-02-nous-md-and-skills-design.md

  brain-rs/server/src/brain.rs      `Brain::with_home`, `is_home_skill`
  brain-rs/server/src/tool_loop.rs  `WithSkill::specs`, `use_grid` (the memory rule)
  every model call site             composes through `with_home`; conversation.rs does not

A system prompt is modelled as its parts: the builder's prompt (`frozen`), the call's notes, then the home
layer. A builder never makes a home part; the theorems take that as a hypothesis. Tool names are strings.
The property tests run the real code.
-/

namespace NousHomeWired

inductive Part where
  | frozen
  | note
  | home
  deriving DecidableEq

/-- `Brain::with_home`: the layer once, last, when the home is not empty. -/
def withHome (hasLayer : Bool) (s : List Part) : List Part :=
  if hasLayer then s ++ [Part.home] else s

/-- Where a prompt leaves for the model; only the conversation cycle sends it as built. -/
inductive Site where
  | chat | chatNoTools | decision | economic | property | social | workThink | loop
  | conversation
  deriving DecidableEq

def toModel (hasLayer : Bool) (site : Site) (s : List Part) : List Part :=
  if site = Site.conversation then s else withHome hasLayer s

/-- P-NOUSMD-03: outside the conversation cycle the layer is there exactly once with a home, never without. -/
theorem nousmd_03_once (hasLayer : Bool) (site : Site) (s : List Part)
    (built : Part.home ∉ s) (h : site ≠ Site.conversation) :
    (toModel hasLayer site s).count Part.home = if hasLayer then 1 else 0 := by
  unfold toModel withHome
  cases hasLayer <;> simp [h, List.count_eq_zero_of_not_mem built]

/-- P-NOUSMD-03: with a home the layer is the last part, after every note. -/
theorem nousmd_03_last (site : Site) (s : List Part) (h : site ≠ Site.conversation) :
    (toModel true site s).getLast? = some Part.home := by
  simp [toModel, withHome, h]

/-- P-NOUSMD-03 (and P-NOUSMD-01 at every site): without a home the prompt leaves exactly as built. -/
theorem nousmd_03_no_home (site : Site) (s : List Part) : toModel false site s = s := by
  unfold toModel withHome
  split <;> rfl

/-- P-NOUSMD-04: a reply to another person on the Grid carries no home layer, whatever the home. -/
theorem nousmd_04_conversation (hasLayer : Bool) (s : List Part) (built : Part.home ∉ s) :
    Part.home ∉ toModel hasLayer Site.conversation s := by
  simpa [toModel] using built

/-- Composing twice would put the layer in twice: why a builder never composes (P-NOUSMD-03). -/
theorem nousmd_03_twice_is_wrong (s : List Part) (built : Part.home ∉ s) :
    (withHome true (withHome true s)).count Part.home = 2 := by
  simp [withHome, List.count_eq_zero_of_not_mem built]

/-- `WithSkill::specs`: `Skill` first, in place of any other tool of that name, when the home has a skill. -/
def offer (hasSkills : Bool) (tools : List String) : List String :=
  if hasSkills then "Skill" :: tools.filter (fun t => t ≠ "Skill") else tools

/-- P-SKILLFILE-04: with a skill, `Skill` is offered exactly once. -/
theorem skillfile_04_once (tools : List String) : (offer true tools).count "Skill" = 1 := by
  simp [offer, List.count_cons, List.count_eq_zero, List.mem_filter]

/-- P-SKILLFILE-04: with a skill, `Skill` comes first and every other tool keeps its order. -/
theorem skillfile_04_first (tools : List String) :
    offer true tools = "Skill" :: tools.filter (fun t => t ≠ "Skill") := by
  simp [offer]

/-- P-SKILLFILE-04: without a skill the loop's tools are exactly as they were. -/
theorem skillfile_04_no_skill (tools : List String) : offer false tools = tools := by
  simp [offer]

/-- `use_grid`'s memory rule: a call other than the home's `Skill` ran, and the model said something. -/
def remembers (hasSkills : Bool) (calls : List String) (said : Bool) : Bool :=
  calls.any (fun n => !(n == "Skill" && hasSkills)) && said

/-- P-SKILLFILE-05: reading skills alone is not using the Grid. -/
theorem skillfile_05_skill_alone (calls : List String) (said : Bool) (h : ∀ c ∈ calls, c = "Skill") :
    remembers true calls said = false := by
  unfold remembers
  have : calls.any (fun n => !(n == "Skill" && true)) = false := by
    rw [List.any_eq_false]
    intro c hc
    simp [h c hc]
  rw [this, Bool.false_and]

/-- P-SKILLFILE-05: a Grid call that ran, with words said, is remembered. -/
theorem skillfile_05_grid_call (calls : List String) (c : String) (hc : c ∈ calls) (hne : c ≠ "Skill") :
    remembers true calls true = true := by
  unfold remembers
  simp only [Bool.and_true, List.any_eq_true]
  exact ⟨c, hc, by simp [hne]⟩

/-- P-SKILLFILE-05: without a skill the rule is the old one (a call ran and something was said). -/
theorem skillfile_05_no_home (calls : List String) (said : Bool) :
    remembers false calls said = (!calls.isEmpty && said) := by
  unfold remembers
  cases calls with
  | nil => simp
  | cons c cs => simp

end NousHomeWired

#print axioms NousHomeWired.nousmd_03_once
#print axioms NousHomeWired.nousmd_03_last
#print axioms NousHomeWired.nousmd_03_no_home
#print axioms NousHomeWired.nousmd_04_conversation
#print axioms NousHomeWired.nousmd_03_twice_is_wrong
#print axioms NousHomeWired.skillfile_04_once
#print axioms NousHomeWired.skillfile_04_first
#print axioms NousHomeWired.skillfile_04_no_skill
#print axioms NousHomeWired.skillfile_05_skill_alone
#print axioms NousHomeWired.skillfile_05_grid_call
#print axioms NousHomeWired.skillfile_05_no_home
