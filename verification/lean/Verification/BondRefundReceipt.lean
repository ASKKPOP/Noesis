namespace BondRefundReceipt
-- P-BONDRECEIPT-01
@[simp] def eligible (sponsor exact mature : Bool) : Bool := sponsor && exact && mature

theorem exactAuthorization (sponsor exact mature : Bool) (h : eligible sponsor exact mature = true) :
    sponsor = true ∧ exact = true ∧ mature = true := by
  simp [eligible, Bool.and_eq_true] at h
  exact ⟨h.1.1, h.1.2, h.2⟩

-- P-BONDRECEIPT-02
@[simp] def directReceipt (refunded : Bool) (amount : Nat) : Nat := if refunded then amount else 0

theorem slashNoReceipt (amount : Nat) : directReceipt false amount = 0 := by rfl

theorem exactAmount (amount : Nat) : directReceipt true amount = amount := by rfl

#print axioms exactAuthorization
#print axioms slashNoReceipt
#print axioms exactAmount
end BondRefundReceipt
