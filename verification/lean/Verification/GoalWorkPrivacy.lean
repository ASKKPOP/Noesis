namespace GoalWorkPrivacy

inductive Source where
  | card | evidence | instruction | telos | intent | home | hook | skill
  deriving DecidableEq, Repr

inductive Mode where
  | configuredPublic | legacy
  deriving DecidableEq

def publicSources : List Source := [.card, .evidence, .instruction]

def sources (mode : Mode) (context : List Source) (hook skill : Bool) : List Source :=
  publicSources ++ (if mode = .configuredPublic then [] else
    context ++ (if hook then [.hook] else []) ++ (if skill then [.skill] else []))

-- P-GOALWORKPRIV-01
theorem public_scope (context : List Source) (hook skill : Bool) :
    sources .configuredPublic context hook skill = publicSources := rfl

-- P-GOALWORKPRIV-02
theorem configured_hook_skill_absent (context : List Source) (hook skill : Bool) :
    Source.hook ∉ sources .configuredPublic context hook skill ∧
    Source.skill ∉ sources .configuredPublic context hook skill := by
  simp [sources, publicSources]

theorem legacy_hook (context : List Source) (skill : Bool) :
    Source.hook ∈ sources .legacy context true skill := by
  simp [sources, publicSources]

theorem legacy_skill (context : List Source) (hook : Bool) :
    Source.skill ∈ sources .legacy context hook true := by
  simp [sources, publicSources]

#print axioms public_scope
#print axioms configured_hook_skill_absent
#print axioms legacy_hook
#print axioms legacy_skill
end GoalWorkPrivacy
