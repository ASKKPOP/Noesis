namespace ConfiguredBondRefund
-- P-BONDDUTY-01
def maySend (current role mature ownScope bound : Bool) : Bool :=
  current && role && mature && ownScope && bound
theorem authority (current role mature ownScope bound : Bool)
    (h : maySend current role mature ownScope bound = true) :
    current = true ∧ role = true ∧ mature = true ∧ ownScope = true ∧ bound = true := by
  simp [maySend, Bool.and_eq_true] at h
  exact ⟨h.1.1.1.1,h.1.1.1.2,h.1.1.2,h.1.2,h.2⟩
-- P-BONDDUTY-02
def acknowledge (sameOwner sameAmount sameId sameType mature : Bool) : Bool :=
  sameOwner && sameAmount && sameId && sameType && mature
theorem receiptExact (o a i t m : Bool) (h : acknowledge o a i t m = true) :
    o = true ∧ a = true ∧ i = true ∧ t = true ∧ m = true := by
  simp [acknowledge, Bool.and_eq_true] at h
  exact ⟨h.1.1.1.1,h.1.1.1.2,h.1.1.2,h.1.2,h.2⟩
def settle (previous current : Bool) : Bool := previous || current
theorem duplicateEffect (a b : Bool) : settle (settle a b) b = settle a b := by cases a <;> cases b <;> decide
-- P-BONDDUTY-03
def first (a b : Nat) : Nat := if a ≤ b then a else b
theorem leastChecked (a b : Nat) : first a b ≤ a ∧ first a b ≤ b := by
  unfold first
  split <;> omega
end ConfiguredBondRefund
