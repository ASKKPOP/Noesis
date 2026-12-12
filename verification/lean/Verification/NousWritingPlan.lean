namespace NousWritingPlan

def commit (size position : Nat) (completed : List Nat) : Option (List Nat) :=
  if position = completed.length + 1 ∧ position ≤ size then
    some (completed ++ [position])
  else none

-- P-NAUTO-03
theorem committed_step_extends_prefix (size position : Nat) (previous next : List Nat)
    (accepted : commit size position previous = some next) :
    position = previous.length + 1 ∧ next = previous ++ [position] := by
  unfold commit at accepted
  split at accepted
  · rename_i allowed
    exact ⟨allowed.1, (Option.some.inj accepted).symm⟩
  · contradiction

#print axioms committed_step_extends_prefix
end NousWritingPlan
