namespace Stage0PairDeploy
-- P-PAIRDEPLOY-01. Keep the prior runtime until the exact paired commit.
def recover (prior candidate : Option Nat) (changed committed : Bool) : Option Nat :=
  if changed && !committed then prior else candidate

theorem precommitRestores (prior candidate : Option Nat) :
  recover prior candidate true false = prior := by simp [recover]
theorem committedKeeps (prior candidate : Option Nat) (changed : Bool) :
  recover prior candidate changed true = candidate := by simp [recover]
#print axioms precommitRestores
#print axioms committedKeeps
end Stage0PairDeploy
