namespace ResearchGrant

def allowed (enabled : Bool) (reserved current : Nat) : Prop :=
  enabled = true ∧ reserved = current

-- P-NAUTO-07
theorem revocation_invalidates_old_reservation
    (reserved current : Nat) (enabled : Bool) (changed : reserved ≠ current) :
    ¬ allowed enabled reserved current := by
  intro authorization
  exact changed authorization.2

#print axioms revocation_invalidates_old_reservation
end ResearchGrant
