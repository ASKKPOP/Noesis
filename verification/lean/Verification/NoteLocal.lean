namespace NoteLocal

def calls (status : Nat) (missing eligible current free : Bool) : Nat :=
  if status == 404 && missing && eligible && current && free then 2 else 1

-- P-NOTELOCAL-01
theorem one_retry (status : Nat) (missing eligible current free : Bool) :
    calls status missing eligible current free ≤ 2 ∧
    (calls status missing eligible current free = 2 ↔
      status = 404 ∧ missing = true ∧ eligible = true ∧ current = true ∧ free = true) := by
  unfold calls
  simp [and_assoc]
  split <;> simp_all
#print axioms one_retry
end NoteLocal
