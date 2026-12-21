namespace Stage0Activation

-- P-GOALACT-01: a local transition requires the exact current persisted mark.
def allowed (available : Bool) (revision digest sealRevision sealDigest : Nat) : Bool :=
  available && decide (revision > 0 ∧ revision = sealRevision ∧ digest = sealDigest)

theorem exactCurrent (available : Bool) (r d sr sd : Nat)
    (h : allowed available r d sr sd = true) :
    available = true ∧ r > 0 ∧ r = sr ∧ d = sd := by
  simp [allowed, Bool.and_assoc] at h
  exact h

theorem staleRejected (available : Bool) (r d sr sd : Nat) (h : sr < r) :
    allowed available r d sr sd = false := by
  simp [allowed, Nat.ne_of_gt h]

theorem unavailableRejected (r d sr sd : Nat) : allowed false r d sr sd = false := by
  simp [allowed]

#print axioms exactCurrent
#print axioms staleRejected
#print axioms unavailableRejected
end Stage0Activation
