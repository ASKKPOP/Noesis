/-
NOUS.md and skill files in the running Rust Brain (2026-12-07, D-MIND-12).
docs/superpowers/specs/2026-12-02-nous-md-and-skills-design.md

  brain-rs/server/src/brain.rs      `Brain::with_home`, `is_home_skill`
  brain-rs/server/src/tool_loop.rs  `WithSkill::specs`, `use_grid` (the memory rule)
  owner/private and legacy sites    compose through `with_home`; conversation and configured
                                    public Work do not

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

/-- Where a prompt leaves for the model. Conversation and configured public Work send it as built. -/
inductive Site where
  | chat | chatNoTools | decision | economic | property | social | workThink | loop
  | conversation | workPublicThink | workPublicLoop | workJoinedLegacy | independentBallot | independentLegislative
  deriving DecidableEq

def permitsHome (site : Site) : Bool :=
  match site with
  | .conversation | .workPublicThink | .workPublicLoop | .independentBallot | .independentLegislative => false
  | _ => true

def toModel (hasLayer : Bool) (site : Site) (s : List Part) : List Part :=
  if permitsHome site then withHome hasLayer s else s

/-- P-NOUSMD-03: eligible owner/private and legacy sites have the layer once with a home, never without. -/
theorem nousmd_03_once (hasLayer : Bool) (site : Site) (s : List Part)
    (built : Part.home ∉ s) (h : permitsHome site = true) :
    (toModel hasLayer site s).count Part.home = if hasLayer then 1 else 0 := by
  unfold toModel withHome
  cases hasLayer <;> simp [h, List.count_eq_zero_of_not_mem built]

/-- P-NOUSMD-03: with a home the layer is the last part, after every note. -/
theorem nousmd_03_last (site : Site) (s : List Part) (h : permitsHome site = true) :
    (toModel true site s).getLast? = some Part.home := by
  simp [toModel, withHome, h]

/-- P-NOUSMD-03 (and P-NOUSMD-01 at every site): without a home the prompt leaves exactly as built. -/
theorem nousmd_03_no_home (site : Site) (s : List Part) : toModel false site s = s := by
  unfold toModel withHome
  split <;> rfl

/-- P-NOUSMD-04: a reply to another person on the Grid carries no home layer, whatever the home. -/
theorem nousmd_04_conversation (hasLayer : Bool) (s : List Part) (built : Part.home ∉ s) :
    Part.home ∉ toModel hasLayer Site.conversation s := by
  simpa [toModel, permitsHome] using built

/-- P-NOUSMD-04: configured public Work plain requests and loops omit the home. -/
theorem nousmd_04_public_work (hasLayer : Bool) (s : List Part) (built : Part.home ∉ s) :
    Part.home ∉ toModel hasLayer .workPublicThink s ∧
    Part.home ∉ toModel hasLayer .workPublicLoop s := by
  simp [toModel, permitsHome, built]

/-- P-NOUSMD-04: a fixed independent civic ballot prompt omits the owner's home. -/
theorem nousmd_04_independent_ballot (hasLayer : Bool) (s : List Part) (built : Part.home ∉ s) :
    Part.home ∉ toModel hasLayer .independentBallot s := by
  simpa [toModel, permitsHome] using built

/-- A legacy joined Work request retains the ordinary home layer. -/
theorem legacy_joined_keeps_home (s : List Part) :
    toModel true .workJoinedLegacy s = withHome true s := rfl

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

/-- P-SKILLFILE-04: a toolset must explicitly support the home Skill wrapper. -/
def offerScoped (supportsHome hasSkills : Bool) (tools : List String) : List String :=
  offer (supportsHome && hasSkills) tools

theorem skillfile_04_scope (hasSkills : Bool) (tools : List String) :
    offerScoped false hasSkills tools = tools := by
  simp [offerScoped, offer]

theorem skillfile_04_eligible (hasSkills : Bool) (tools : List String) :
    offerScoped true hasSkills tools = offer hasSkills tools := by
  simp [offerScoped]

def permitsSkill (site : Site) : Bool :=
  match site with
  | .conversation | .workPublicThink | .workPublicLoop | .workJoinedLegacy | .independentBallot | .independentLegislative => false
  | _ => true

def offerAt (site : Site) (hasSkills : Bool) (tools : List String) : List String :=
  offerScoped (permitsSkill site) hasSkills tools

theorem joined_work_no_home_skill (hasSkills : Bool) (tools : List String) :
    offerAt .workJoinedLegacy hasSkills tools = tools ∧
    offerAt .workPublicLoop hasSkills tools = tools := by
  simp [offerAt, permitsSkill, offerScoped, offer]

theorem independent_ballot_no_home_skill (hasSkills : Bool) :
    offerAt .independentBallot hasSkills [] = [] := by
  simp [offerAt, permitsSkill, offerScoped, offer]

/-- P-NOUSMD-04: the independent legislative prompt omits home and offers no private Skill. -/
theorem nousmd_04_independent_legislative (hasLayer hasSkills : Bool) (s : List Part) (built : Part.home ∉ s) :
    Part.home ∉ toModel hasLayer .independentLegislative s ∧ offerAt .independentLegislative hasSkills [] = [] := by
  simp [toModel, permitsHome, offerAt, permitsSkill, offerScoped, offer, built]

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
#print axioms NousHomeWired.nousmd_04_public_work
#print axioms NousHomeWired.nousmd_04_independent_ballot
#print axioms NousHomeWired.independent_ballot_no_home_skill
#print axioms NousHomeWired.nousmd_04_independent_legislative
#print axioms NousHomeWired.legacy_joined_keeps_home
#print axioms NousHomeWired.nousmd_03_twice_is_wrong
#print axioms NousHomeWired.skillfile_04_once
#print axioms NousHomeWired.skillfile_04_first
#print axioms NousHomeWired.skillfile_04_no_skill
#print axioms NousHomeWired.skillfile_04_scope
#print axioms NousHomeWired.skillfile_04_eligible
#print axioms NousHomeWired.joined_work_no_home_skill
#print axioms NousHomeWired.skillfile_05_skill_alone
#print axioms NousHomeWired.skillfile_05_grid_call
#print axioms NousHomeWired.skillfile_05_no_home
