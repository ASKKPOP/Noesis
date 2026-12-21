namespace Stage0DockerIdentity
-- P-GRIDPROOF-03: classic config ID, or exact manifest ID with both daemon descriptors.
def identity (mode containerDescriptor imageDescriptor : Nat) (repo : Bool) : Bool :=
  repo && decide ((mode = 0 ∧ containerDescriptor ≤ 1 ∧ imageDescriptor ≤ 1) ∨
    (mode = 1 ∧ containerDescriptor = 1 ∧ imageDescriptor = 1))

theorem exactIdentity (mode c i : Nat) (repo : Bool) (h : identity mode c i repo = true) :
    repo = true ∧ ((mode = 0 ∧ c ≤ 1 ∧ i ≤ 1) ∨ (mode = 1 ∧ c = 1 ∧ i = 1)) := by
  simp [identity] at h
  exact h
#print axioms exactIdentity
end Stage0DockerIdentity
