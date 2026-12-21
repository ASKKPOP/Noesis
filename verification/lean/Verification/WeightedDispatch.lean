namespace WeightedDispatch
-- P-WEIGHTDISPATCH-01: only the exact selected key can reserve or repeat.
def canReserve (selected pending key : Nat) : Bool :=
  decide (key > 0 ∧ key = selected ∧ (pending = 0 ∨ pending = key))

def reconcile (pending receipt : Nat) := if pending = receipt then 0 else pending

theorem exactKey (selected pending key : Nat) (h : canReserve selected pending key = true) :
    key = selected ∧ (pending = 0 ∨ pending = key) := by
  simp [canReserve] at h
  exact h.2

theorem unrelatedReceiptPreserves (pending receipt : Nat) (h : pending ≠ receipt) :
    reconcile pending receipt = pending := by simp [reconcile,h]

#print axioms exactKey
#print axioms unrelatedReceiptPreserves
end WeightedDispatch
