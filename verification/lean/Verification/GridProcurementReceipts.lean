namespace GridProcurementReceipts

-- P-GRIDPROC-01: only a matching owner with a fresh live projection may act.
def authorized (owner fresh live : Bool) : Bool := owner && fresh && live

theorem exactCurrent (owner fresh live : Bool) (h : authorized owner fresh live = true) :
    owner = true ∧ fresh = true ∧ live = true := by
  simp [authorized, Bool.and_eq_true] at h
  exact ⟨h.1.1, h.1.2, h.2⟩

-- P-GRIDPROC-03: initial role observation never replaces the locked current role.
def lockedActor (observed current : Bool) : Bool := observed && current

theorem lockedActive (observed current : Bool) (h : lockedActor observed current = true) :
    observed = true ∧ current = true := by
  simp [lockedActor, Bool.and_eq_true] at h
  exact h

-- P-GRIDPROC-02: the effect and receipt transition commit and reject together.
def commit (priorEffect priorReceipt used allowed : Bool) : Bool × Bool :=
  if !used && allowed then (true, true) else (priorEffect, priorReceipt)

theorem matchingCommit (effect receipt used allowed : Bool) (h : effect = receipt) :
    (commit effect receipt used allowed).1 = (commit effect receipt used allowed).2 := by
  subst receipt
  cases used <;> cases allowed <;> rfl

theorem reusedKeyUnchanged (effect receipt allowed : Bool) :
    commit effect receipt true allowed = (effect, receipt) := by
  rfl

#print axioms exactCurrent
#print axioms lockedActive
#print axioms matchingCommit
#print axioms reusedKeyUnchanged
end GridProcurementReceipts
