namespace PythonConfiguredDuties

-- P-PYCD-01: the selected duty is a funded current obligation.
def mayPay (active valid funded due assessed denied : Bool) : Bool :=
  active && valid && funded && (if due then assessed else !denied)

theorem authorizedFunded (active valid funded due assessed denied : Bool)
    (h : mayPay active valid funded due assessed denied = true) :
    active = true ∧ valid = true ∧ funded = true := by
  simp [mayPay, Bool.and_eq_true] at h
  exact ⟨h.1.1.1, h.1.1.2, h.1.2⟩

-- P-PYCD-02: accepted receipt is exact.
def receipt (sent exact : Bool) : Bool := sent && exact

theorem exactAcknowledgement (sent exact : Bool) (h : receipt sent exact = true) :
    sent = true ∧ exact = true := by
  simpa [receipt, Bool.and_eq_true] using h

-- P-PYCD-03: local informed decision, matching authority and durable reservation.
def mayCommit (active localView durable exactAuthority : Bool) : Bool :=
  active && localView && durable && exactAuthority

theorem durableCommit (active localView durable exactAuthority : Bool)
    (h : mayCommit active localView durable exactAuthority = true) :
    active = true ∧ localView = true ∧ durable = true ∧ exactAuthority = true := by
  simp [mayCommit, Bool.and_eq_true] at h
  exact ⟨h.1.1.1, h.1.1.2, h.1.2, h.2⟩

-- P-PYCD-04: the durable pending projection survives uncertain receipts.
def retainPending (pending exactReceipt : Bool) : Bool :=
  pending && !exactReceipt

theorem retainedUntilExact (exactReceipt : Bool) :
    retainPending true exactReceipt = !exactReceipt := by
  cases exactReceipt <;> rfl

-- P-PYCD-04: recording or acknowledging a separate obligation preserves the original binding.
def setBinding (journal : Nat → Bool) (key : Nat) (present : Bool) : Nat → Bool :=
  fun id => if id = key then present else journal id

theorem unrelatedBindingRetained (journal : Nat → Bool) (id key : Nat) (present : Bool)
    (h : id ≠ key) : setBinding journal key present id = journal id := by
  simp [setBinding, h]

#print axioms unrelatedBindingRetained

#print axioms retainedUntilExact
#print axioms authorizedFunded
#print axioms exactAcknowledgement
#print axioms durableCommit

end PythonConfiguredDuties
