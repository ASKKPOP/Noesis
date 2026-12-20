namespace Stage0Consumer

-- P-GOALCONSUMER-01: independently measured actual local runtime and joined Grid proof are required.
def verified (signature evidence localArtifact gridProof : Bool) : Bool :=
  signature && evidence && localArtifact && gridProof

theorem exactPair (signature evidence localArtifact gridProof : Bool)
    (h : verified signature evidence localArtifact gridProof = true) :
    signature = true ∧ evidence = true ∧ localArtifact = true ∧ gridProof = true := by
  simp [verified, Bool.and_assoc] at h
  exact h

-- P-GOALCONSUMER-02: one durable record for both engines, no auto-init on absence.
def gate (openState verified : Bool) (oldRev oldDigest newRev newDigest : Nat) : Bool :=
  openState && verified && decide (newRev > oldRev ∨ (newRev = oldRev ∧ newDigest = oldDigest))

def commit (openState verified : Bool) (oldRev oldDigest newRev newDigest : Nat) : Nat × Nat :=
  if gate openState verified oldRev oldDigest newRev newDigest then (newRev,newDigest) else (oldRev,oldDigest)

theorem unavailableHolds (verified : Bool) (a b c d : Nat) : commit false verified a b c d = (a,b) := by
  simp [commit,gate]

theorem monotonicSharedRecord (available verified : Bool) (a b c d : Nat) : a ≤ (commit available verified a b c d).1 := by
  by_cases h : gate available verified a b c d = true
  · have order := h
    simp [gate, Bool.and_assoc] at order
    simp [commit,h]
    cases order.2.2 with
    | inl gt => exact Nat.le_of_lt gt
    | inr eq => exact Nat.le_of_eq eq.1.symm
  · simp [commit,h]

theorem equivocationRefused (available verified : Bool) (a b d : Nat)
    (h : gate available verified a b a d = true) : b = d := by
  simp [gate, Bool.and_assoc] at h
  exact h.2.2.symm

#print axioms exactPair
#print axioms unavailableHolds
#print axioms monotonicSharedRecord
#print axioms equivocationRefused
end Stage0Consumer
