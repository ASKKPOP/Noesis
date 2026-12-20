namespace PythonProcurement

-- P-PYPROC-01
def maySend (enabled current owner live payload ready derived : Bool) : Bool :=
  enabled && ready && owner && live && payload && (current || derived)

theorem authorized (enabled current owner live payload ready derived : Bool)
    (h : maySend enabled current owner live payload ready derived = true) :
    enabled = true ∧ ready = true ∧ owner = true ∧ live = true ∧ payload = true ∧
    (current = true ∨ derived = true) := by
  simp [maySend, Bool.and_eq_true, Bool.or_eq_true] at h
  exact ⟨h.1.1.1.1.1, h.1.1.1.1.2, h.1.1.1.2, h.1.1.2, h.1.2, h.2⟩

-- P-PYPROC-02
inductive Phase where
  | ready | uncertain | held | done
  deriving DecidableEq

def acknowledge (phase : Phase) (exact : Bool) : Phase :=
  if (phase == .uncertain || phase == .held) && exact then .done else phase

def transactionalEffect (committed effect : Bool) : Bool :=
  committed || effect

theorem uncertainRetained : acknowledge .uncertain false = .uncertain := by decide
theorem exactAcknowledgment (exact : Bool) (h : acknowledge .uncertain exact = .done) :
    exact = true := by cases exact <;> simp_all [acknowledge]
theorem duplicateEffect (prior next : Bool) :
    transactionalEffect (transactionalEffect prior next) next = transactionalEffect prior next := by
  cases prior <;> cases next <;> decide

-- P-PYPROC-03
def mayBuild (acknowledged own active sameDigest sameRound : Bool) : Bool :=
  acknowledged && own && active && sameDigest && sameRound

theorem buildHasEvidence (acknowledged own active sameDigest sameRound : Bool)
    (h : mayBuild acknowledged own active sameDigest sameRound = true) :
    acknowledged = true ∧ own = true ∧ active = true ∧ sameDigest = true ∧ sameRound = true := by
  simp [mayBuild, Bool.and_eq_true] at h
  exact ⟨h.1.1.1.1, h.1.1.1.2, h.1.1.2, h.1.2, h.2⟩

end PythonProcurement
