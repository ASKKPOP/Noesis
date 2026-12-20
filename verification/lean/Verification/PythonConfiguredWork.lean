namespace PythonConfiguredWork

-- P-PYWORK-01
def mayWrite (active role scope manual consent current assigned : Bool) : Bool :=
  active && role && scope && (if manual then consent && current else assigned)

theorem authority (active role scope manual consent current assigned : Bool)
    (h : mayWrite active role scope manual consent current assigned = true) :
    active = true ∧ role = true ∧ scope = true ∧
      (if manual then consent = true ∧ current = true else assigned = true) := by
  simp [mayWrite, Bool.and_eq_true] at h
  exact ⟨h.1.1.1, h.1.1.2, h.1.2, h.2⟩

-- P-PYWORK-02
def clockProof (bound sameEpoch sameBoot evidence inDeadline : Bool) : Bool :=
  bound && sameEpoch && sameBoot && evidence && inDeadline

def deployProof (recorded independent : Bool) : Bool := recorded && independent

theorem clockBound (bound sameEpoch sameBoot evidence inDeadline : Bool)
    (h : clockProof bound sameEpoch sameBoot evidence inDeadline = true) :
    bound = true ∧ sameEpoch = true ∧ sameBoot = true ∧ evidence = true ∧ inDeadline = true := by
  simp [clockProof, Bool.and_eq_true] at h
  exact ⟨h.1.1.1.1, h.1.1.1.2, h.1.1.2, h.1.2, h.2⟩

theorem independentDeploy (recorded independent : Bool)
    (h : deployProof recorded independent = true) :
    recorded = true ∧ independent = true := by
  simpa [deployProof, Bool.and_eq_true] using h

-- P-PYWORK-02: exact approved public packet or matching public Space proof.
def batteryProof (published exactDigest approvedPlan : Bool) : Bool :=
  published && exactDigest && approvedPlan

def spaceProof (credentialFree own open_ maintained desk : Bool) : Bool :=
  credentialFree && own && open_ && maintained && desk

theorem batteryEvidence (published exactDigest approvedPlan : Bool)
    (h : batteryProof published exactDigest approvedPlan = true) :
    published = true ∧ exactDigest = true ∧ approvedPlan = true := by
  simp [batteryProof, Bool.and_eq_true] at h
  exact ⟨h.1.1, h.1.2, h.2⟩

theorem spaceEvidence (credentialFree own open_ maintained desk : Bool)
    (h : spaceProof credentialFree own open_ maintained desk = true) :
    credentialFree = true ∧ own = true ∧ open_ = true ∧ maintained = true ∧ desk = true := by
  simp [spaceProof, Bool.and_eq_true] at h
  exact ⟨h.1.1.1.1, h.1.1.1.2, h.1.1.2, h.1.2, h.2⟩

-- P-PYWORK-03
inductive Phase where
  | ready | uncertain | held | done
  deriving DecidableEq

def acknowledge (phase : Phase) (exact : Bool) : Phase :=
  if (phase == .uncertain || phase == .held) && exact then .done else phase

def effect (prior next : Bool) : Bool := prior || next

theorem retained : acknowledge .uncertain false = .uncertain := by decide
theorem exactReceipt (exact : Bool) (h : acknowledge .uncertain exact = .done) :
    exact = true := by cases exact <;> simp_all [acknowledge]
theorem duplicateEffect (prior next : Bool) :
    effect (effect prior next) next = effect prior next := by cases prior <;> cases next <;> decide

end PythonConfiguredWork
