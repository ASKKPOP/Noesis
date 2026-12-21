namespace Stage0GridProof

-- P-GRIDPROOF-01: every independent immutable-image observation is required.
def measured (signature manifest config repo secured : Bool) : Bool := signature && manifest && config && repo && secured

theorem exactMeasured (s m c r p : Bool) (h : measured s m c r p = true) :
    s = true ∧ m = true ∧ c = true ∧ r = true ∧ p = true := by
  simp [measured, Bool.and_assoc] at h
  exact h

def serve (measured auth standing : Bool) (file live : Nat) : Bool := measured && auth && standing && decide (file = live)

theorem currentContainer (m a s : Bool) (f l : Nat) (h : serve m a s f l = true) : f = l := by
  simp [serve,Bool.and_assoc] at h
  exact h.2.2.2

-- P-GRIDPROOF-02: current joined Brain and exact pair/challenge are required.
theorem authenticated (m a s : Bool) (f l : Nat) (h : serve m a s f l = true) : a = true ∧ s = true := by
  simp [serve,Bool.and_assoc] at h
  exact ⟨h.2.1,h.2.2.1⟩

def consume (served pair : Bool) (sent echoed : Nat) : Bool := served && pair && decide (sent = echoed)

theorem exactChallenge (s p : Bool) (a b : Nat) (h : consume s p a b = true) : s = true ∧ p = true ∧ a = b := by
  simp [consume,Bool.and_assoc] at h
  exact h

#print axioms exactMeasured
#print axioms currentContainer
#print axioms authenticated
#print axioms exactChallenge
end Stage0GridProof
