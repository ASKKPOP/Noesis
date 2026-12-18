namespace DirectRead

inductive Provider where
  | openai
  | omlx
  | other
  deriving DecidableEq

def direct : Provider → Bool
  | .openai => true
  | .omlx => true
  | .other => false

def reserve (provider : Provider) (joined automatic enabled current idle : Bool) (now due : Nat) :=
  direct provider && joined && automatic && enabled && current && idle && decide (due ≤ now)

-- P-DIRECTREAD-01
theorem directAvailable (p : Provider) (j a e c i : Bool) (now due : Nat) :
    reserve p j a e c i now due = true ↔
      (p = .openai ∨ p = .omlx) ∧ j = true ∧ a = true ∧ e = true ∧
      c = true ∧ i = true ∧ due ≤ now := by
  cases p <;> simp [reserve, direct, and_assoc]

#print axioms directAvailable
end DirectRead
