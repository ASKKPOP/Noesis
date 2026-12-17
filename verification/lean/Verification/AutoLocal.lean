namespace AutoLocal

def choose (eligible installed available : Bool) : Bool :=
  eligible && installed && !available

-- P-AUTOLOCAL-01
theorem installed_only (eligible installed available : Bool) :
    choose eligible installed available = true ↔
    eligible = true ∧ installed = true ∧ available = false := by
  simp [choose, and_assoc]
#print axioms installed_only
end AutoLocal
