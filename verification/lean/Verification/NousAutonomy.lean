namespace NousAutonomy

inductive Mode where
  | automatic | confirm | orders
  deriving DecidableEq

def permitted (mode : Mode) (paused : Bool) (revision : Nat)
    (approval : Option Nat) : Prop :=
  paused = false ∧ (mode = .automatic ∨ (mode = .confirm ∧ approval = some revision))

-- P-NAUTO-01
theorem stale_approval_denied (old current : Nat) (paused : Bool) (changed : old ≠ current) :
    ¬ permitted .confirm paused current (some old) := by
  rintro ⟨_, automatic | ⟨_, approval⟩⟩
  · cases automatic
  · exact changed (Option.some.inj approval)

def claim (claimed : Bool) : Option Bool :=
  if claimed then none else some true

-- P-NAUTO-02
theorem successful_claim_cannot_be_repeated (old next : Bool)
    (success : claim old = some next) : claim next = none := by
  cases old <;> simp [claim] at success
  subst next
  rfl

#print axioms stale_approval_denied
#print axioms successful_claim_cannot_be_repeated
end NousAutonomy
