namespace WorkSetup

inductive Stage where
  | define | plan | other
  deriving DecidableEq

inductive Action where
  | define | setPlan | skip
  deriving DecidableEq

def choose (auto assigned person accepted empty approved : Bool) (stage : Stage) :=
  if auto && assigned && person && accepted && empty && !approved then
    match stage with
    | .define => Action.define
    | .plan => Action.setPlan
    | .other => Action.skip
  else Action.skip

-- P-WORKSETUP-01
theorem builder_only (auto assigned person accepted empty approved : Bool) (stage : Stage)
    (attempt : choose auto assigned person accepted empty approved stage ≠ .skip) :
    auto = true ∧ assigned = true ∧ person = true ∧ accepted = true ∧
      empty = true ∧ approved = false ∧ (stage = .define ∨ stage = .plan) := by
  cases stage <;> simp [choose, and_assoc] at attempt ⊢ <;> exact attempt

def retained (structured current : Bool) (size limit version : Nat) :=
  structured && current && decide (0 < size ∧ size ≤ limit ∧ 0 < version ∧ version < 2^53 - 1)

-- The validated setup draft is private even when the shape and version are valid.
def submitted (_draft : Bool) : Bool := false

-- P-WORKSETUP-02
theorem guarded_draft (structured current : Bool) (size limit version : Nat) :
    retained structured current size limit version = true ↔
      structured = true ∧ current = true ∧ 0 < size ∧ size ≤ limit ∧
      0 < version ∧ version < 2^53 - 1 := by
  simp [retained, and_assoc]

theorem setup_no_public_submission (draft : Bool) : submitted draft = false := by rfl

def idle (auto current active attempted : Bool) : Nat :=
  if auto && current && !active && !attempted then 1 else 0

-- P-IDLETURN-01
theorem idle_once (auto current active attempted : Bool) :
    idle auto current active attempted = 1 ↔
      auto = true ∧ current = true ∧ active = false ∧ attempted = false := by
  simp [idle, and_assoc]

#print axioms builder_only
#print axioms guarded_draft
#print axioms idle_once
end WorkSetup
