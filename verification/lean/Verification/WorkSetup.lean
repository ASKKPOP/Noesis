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

def post (structured current : Bool) (size limit version : Nat) :=
  if structured && current && decide (0 < size ∧ size ≤ limit ∧ 0 < version ∧ version < 2^53 - 1)
    then some version else none

def record (sent : Option Nat) (ok sameCard : Bool) (receipt : Nat) :=
  match sent with
  | none => false
  | some v => ok && sameCard && decide (receipt = v + 1)

-- P-WORKSETUP-02
theorem guarded_draft (structured current ok sameCard : Bool) (size limit version receipt : Nat) :
    record (post structured current size limit version) ok sameCard receipt = true ↔
      structured = true ∧ current = true ∧ 0 < size ∧ size ≤ limit ∧
      0 < version ∧ version < 2^53 - 1 ∧ ok = true ∧ sameCard = true ∧ receipt = version + 1 := by
  unfold post
  split
  · rename_i h
    simp only [Bool.and_eq_true, decide_eq_true_eq] at h
    rcases h with ⟨⟨a,b⟩,c,d,e,f⟩
    simp [record, a,b,c,d,e,f, and_assoc]
  · rename_i h
    exact iff_of_false (by simp [record]) (fun ⟨a,b,c,d,e,f,_⟩ => h (by simp [a,b,c,d,e,f]))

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
