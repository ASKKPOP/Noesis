namespace GoalDutyConcurrency

inductive Economic where
  | none | legacy | typed
  deriving DecidableEq

def available (current otherBusy : Bool) (economic : Economic) : Bool :=
  current && !otherBusy && economic != .legacy

-- P-GOALPAY-03
theorem typed_poll_nonblocking (current otherBusy : Bool) :
    available current otherBusy .typed = (current && !otherBusy) := by
  simp [available]

theorem legacy_poll_blocks (current otherBusy : Bool) :
    available current otherBusy .legacy = false := by
  simp [available]

theorem current_and_free (current otherBusy : Bool) (economic : Economic)
    (h : available current otherBusy economic = true) :
    current = true ∧ otherBusy = false ∧ economic ≠ .legacy := by
  simpa [available, and_assoc] using h

#print axioms typed_poll_nonblocking
#print axioms legacy_poll_blocks
#print axioms current_and_free
end GoalDutyConcurrency
