namespace GoalDeployReceipt

structure Snapshot where
  joined : Bool
  active : Bool
  requestRevision : Nat
  ownerRevision : Nat
  safeId : Bool
  roleOK : Bool
  versionOK : Bool
  verifiedCardEvidence : Bool
  readOK : Bool

def canDispatch (s : Snapshot) : Bool :=
  s.joined && s.active && s.ownerRevision == s.requestRevision && s.safeId &&
    s.roleOK && s.versionOK && s.verifiedCardEvidence && s.readOK

inductive Body where
  | fixedCardReceipt
  | other
  deriving DecidableEq

def payload (s : Snapshot) : Option Body :=
  if canDispatch s then some .fixedCardReceipt else none

-- P-GOALDEPLOY-01
theorem dispatch_authorized (s : Snapshot) (body : Body) (h : payload s = some body) :
    s.joined = true ∧ s.active = true ∧ s.ownerRevision = s.requestRevision ∧
    s.safeId = true ∧ s.roleOK = true ∧ s.versionOK = true ∧
    s.verifiedCardEvidence = true ∧ s.readOK = true := by
  simp [payload, canDispatch, and_assoc] at h
  rcases h with ⟨joined, active, revision, id, role, version, evidence, read, _⟩
  exact ⟨joined, active, revision, id, role, version, evidence, read⟩

theorem stale_revision_refuses (s : Snapshot) (h : s.ownerRevision ≠ s.requestRevision) :
    payload s = none := by
  simp [payload, canDispatch, h]

structure Reply where
  httpOK : Bool
  targetOK : Bool
  nextVersionOK : Bool
  stageOK : Bool
  lineageOK : Bool
  fixedTextOK : Bool

def acknowledged (r : Reply) : Bool :=
  r.httpOK && r.targetOK && r.nextVersionOK && r.stageOK && r.lineageOK && r.fixedTextOK

def recorded (s : Snapshot) (r : Reply) : Bool :=
  (payload s == some .fixedCardReceipt) && acknowledged r

-- P-GOALDEPLOY-02
theorem fixed_only (s : Snapshot) (body : Body) (h : payload s = some body) :
    body = .fixedCardReceipt := by
  simp [payload] at h
  exact h.2.symm

theorem receipt_exact (s : Snapshot) (r : Reply) (h : recorded s r = true) :
    payload s = some .fixedCardReceipt ∧ r.httpOK = true ∧ r.targetOK = true ∧
    r.nextVersionOK = true ∧ r.stageOK = true ∧ r.lineageOK = true ∧ r.fixedTextOK = true := by
  simp only [recorded, acknowledged, Bool.and_eq_true, beq_iff_eq, and_assoc] at h
  exact h

#print axioms dispatch_authorized
#print axioms stale_revision_refuses
#print axioms fixed_only
#print axioms receipt_exact
end GoalDeployReceipt
