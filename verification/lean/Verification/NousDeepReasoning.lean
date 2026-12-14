namespace Verification.NousDeepReasoning

inductive Phase where
  | plan | draft | review
  deriving DecidableEq

inductive Family where
  | qwen3 | gptOss | other
  deriving DecidableEq

inductive Effort where
  | none | low | on | high
  deriving DecidableEq

def dedicated (phase : Phase) : Bool := decide (phase ≠ .draft)

def budget (phase : Phase) : Nat := if dedicated phase then 4096 else 900

def openAI (deep json tools images stop : Bool) : Effort :=
  if deep && json && !tools && !images && !stop then .high else .none

def ollama (isLocal deep json : Bool) (explicit : Option Bool) (family : Family) : Effort :=
  if explicit = some true then .on
  else if isLocal && deep && json && decide (explicit = none) then
    match family with
    | .qwen3 => .on
    | .gptOss => .high
    | .other => .none
  else if family = .gptOss then .low else .none

inductive OutputFormat where
  | plain | json | schema
  deriving DecidableEq

def format (cloud json tools isLocal hasSchema : Bool) : OutputFormat :=
  if !json then .plain
  else if cloud then if tools then .plain else .json
  else if isLocal && hasSchema then .schema else .json

def project (content : Option String) (_thinking : Option String) : Option String := content

-- P-NAUTO-10
theorem cloudEffortContract (deep json tools images stop : Bool) :
    openAI deep json tools images stop = .high ↔
      deep = true ∧ json = true ∧ tools = false ∧ images = false ∧ stop = false := by
  cases deep <;> cases json <;> cases tools <;> cases images <;> cases stop <;> decide

theorem localHighEffortContract (isLocal deep json : Bool) (explicit : Option Bool) (family : Family) :
    ollama isLocal deep json explicit family = .high ↔
      isLocal = true ∧ deep = true ∧ json = true ∧ explicit = none ∧ family = .gptOss := by
  cases isLocal <;> cases deep <;> cases json <;> cases family <;> (cases explicit with
  | none => decide
  | some enabled => cases enabled <;> decide)

theorem qwenThinkingContract (isLocal deep json : Bool) (explicit : Option Bool) :
    ollama isLocal deep json explicit .qwen3 = .on ↔
      explicit = some true ∨ (isLocal = true ∧ deep = true ∧ json = true ∧ explicit = none) := by
  cases isLocal <;> cases deep <;> cases json <;> (cases explicit with
  | none => decide
  | some enabled => cases enabled <;> decide)

theorem dedicatedWritingBudgets (phase : Phase) :
    (phase = .draft → budget phase = 900) ∧ (phase ≠ .draft → budget phase = 4096) := by
  cases phase <;> decide

theorem structuredOutputContract (cloud json tools isLocal hasSchema : Bool) :
    format cloud json tools isLocal hasSchema ≠ .plain ↔
      json = true ∧ (cloud = false ∨ tools = false) := by
  cases cloud <;> cases json <;> cases tools <;> cases isLocal <;> cases hasSchema <;> decide

theorem privateThinkingDoesNotProject (content thinking : Option String) :
    project content thinking = content := rfl

#print axioms cloudEffortContract
#print axioms localHighEffortContract
#print axioms qwenThinkingContract
#print axioms dedicatedWritingBudgets
#print axioms structuredOutputContract
#print axioms privateThinkingDoesNotProject

end Verification.NousDeepReasoning
