namespace GoalExecutorReadiness

structure Row where
  registrationCount : Nat
  exactIdentity : Bool
  completeBinding : Bool
  runner : Bool
  receiptCount : Nat
  receiptMatches : Bool
  remainingCasesReady : Bool
  otherRowsReady : Bool
  unexpected : Bool
  runtimeValid : Bool

def ready (r : Row) : Bool :=
  (r.registrationCount == 1) && r.exactIdentity && r.completeBinding && r.runner &&
  (r.receiptCount == 1) && r.receiptMatches && r.remainingCasesReady && r.otherRowsReady &&
  !r.unexpected && r.runtimeValid

-- P-GOALREADY-01
theorem exact_registration (r : Row) (accepted : ready r = true) :
    r.registrationCount = 1 ∧ r.exactIdentity = true ∧ r.otherRowsReady = true ∧
    r.unexpected = false ∧ r.runtimeValid = true := by
  simp [ready] at accepted
  rcases accepted with ⟨⟨⟨⟨⟨⟨⟨⟨⟨count, exactId⟩, binding⟩, runner⟩, receiptCount⟩, receiptMatches⟩,
    casesReady⟩, others⟩, unexpected⟩, runtime⟩
  exact ⟨count, exactId, others, unexpected, runtime⟩

-- P-GOALREADY-02
theorem complete_receipts (r : Row) (accepted : ready r = true) :
    r.completeBinding = true ∧ r.runner = true ∧ r.receiptCount = 1 ∧ r.receiptMatches = true ∧ r.remainingCasesReady = true := by
  simp [ready] at accepted
  rcases accepted with ⟨⟨⟨⟨⟨⟨⟨⟨⟨count, exactId⟩, binding⟩, runner⟩, receiptCount⟩, receiptMatches⟩,
    casesReady⟩, others⟩, unexpected⟩, runtime⟩
  exact ⟨binding, runner, receiptCount, receiptMatches, casesReady⟩

#print axioms exact_registration
#print axioms complete_receipts
end GoalExecutorReadiness
