namespace AppealSanctionGate
-- P-APPEALGATE-01: exact own appeal route retains access for active sanctioned citizens.
def gate (active available regular appeal : Bool) : Bool := active && available && (regular || appeal)
theorem active_required (a v s r : Bool) (h : gate a v s r = true) : a = true ∧ v = true := by
  simp [gate, Bool.and_assoc] at h
  exact ⟨h.1, h.2.1⟩
theorem scoped_sanction_access : gate true true false true = true ∧ gate true true false false = false := by decide
#print axioms active_required
#print axioms scoped_sanction_access
end AppealSanctionGate
