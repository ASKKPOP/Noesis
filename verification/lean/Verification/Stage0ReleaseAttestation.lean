namespace Stage0ReleaseAttestation

-- P-GOALATTEST-01: the producer has only qualified evidence, and requires its complete inventory.
def mayPrepare (verifiedRuns requiredRuns : Nat) (distinct exact : Bool) : Bool :=
  decide (verifiedRuns = requiredRuns) && distinct && exact

theorem fullEvidence (verifiedRuns requiredRuns : Nat) (distinct exact : Bool)
    (h : mayPrepare verifiedRuns requiredRuns distinct exact = true) :
    verifiedRuns = requiredRuns ∧ distinct = true ∧ exact = true := by
  simp [mayPrepare, Bool.and_assoc] at h
  exact h

-- P-GOALATTEST-02 and P-GOALATTEST-03: signature, exact pairing, full evidence, and no revision rollback.
def mayAccept (signed complete paired : Bool) (oldRev oldDigest newRev newDigest : Nat) : Bool :=
  signed && complete && paired && decide (newRev > oldRev ∨ (newRev = oldRev ∧ newDigest = oldDigest))

def transition (signed complete paired : Bool) (oldRev oldDigest newRev newDigest : Nat) : Nat × Nat :=
  if mayAccept signed complete paired oldRev oldDigest newRev newDigest then (newRev,newDigest) else (oldRev,oldDigest)

theorem exactSignaturePair (signed complete paired : Bool) (a b c d : Nat)
    (h : mayAccept signed complete paired a b c d = true) : signed = true ∧ complete = true ∧ paired = true := by
  simp [mayAccept, Bool.and_assoc] at h
  exact ⟨h.1,h.2.1,h.2.2.1⟩

theorem monotonic (signed complete paired : Bool) (a b c d : Nat) :
    a ≤ (transition signed complete paired a b c d).1 := by
  by_cases h : mayAccept signed complete paired a b c d = true
  · have order := h
    simp [mayAccept, Bool.and_assoc] at order
    simp [transition,h]
    cases order.2.2.2 with
    | inl gt => exact Nat.le_of_lt gt
    | inr eq => exact Nat.le_of_eq eq.1.symm
  · simp [transition,h]

theorem sameRevisionExact (signed complete paired : Bool) (a b d : Nat)
    (h : mayAccept signed complete paired a b a d = true) : b = d := by
  simp [mayAccept, Bool.and_assoc] at h
  exact h.2.2.2.symm

theorem rejectPreserves (signed complete paired : Bool) (a b c d : Nat)
    (h : mayAccept signed complete paired a b c d = false) :
    transition signed complete paired a b c d = (a,b) := by simp [transition,h]

#print axioms fullEvidence
#print axioms exactSignaturePair
#print axioms monotonic
#print axioms sameRevisionExact
#print axioms rejectPreserves
end Stage0ReleaseAttestation
