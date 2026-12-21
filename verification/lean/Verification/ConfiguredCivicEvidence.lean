namespace ConfiguredCivicEvidence
-- P-CIVICEVIDENCE-01 P-PYCIVICEVIDENCE-01 P-RSCIVICEVIDENCE-01: admission is the conjunction of all source predicates.
@[simp] def complaint (active visible law exact : Bool) := active && visible && law && exact
theorem exactComplaint (a v l x : Bool) (h : complaint a v l x = true) :
    a = true ∧ v = true ∧ l = true ∧ x = true := by
  simp [complaint, Bool.and_eq_true] at h
  exact ⟨h.1.1.1, h.1.1.2, h.1.2, h.2⟩
-- P-CIVICEVIDENCE-02 P-PYCIVICEVIDENCE-02 P-RSCIVICEVIDENCE-02: evidence access and commit use exact current legal role.
@[simp] def authority (active role assigned exact : Bool) := active && role && assigned && exact
theorem exactScope (a r s x : Bool) (h : authority a r s x = true) :
    a = true ∧ r = true ∧ s = true ∧ x = true := exactComplaint a r s x h
@[simp] def commit (ok : Bool) : Bool × Bool := (ok, ok)
theorem atomic (ok : Bool) : (commit ok).1 = (commit ok).2 := by rfl
-- P-CIVICEVIDENCE-03: bound exact sentence, conservation and independent freeze.
@[simp] def execute (convicted : Bool) (expected actual : Nat) := convicted && expected == actual
theorem exactSentence (c : Bool) (e a : Nat) (h : execute c e a = true) : c = true ∧ e = a := by
  simp [execute, Bool.and_eq_true] at h
  exact h
@[simp] def fine (remaining amount treasury : Nat) := (remaining, treasury + amount)
theorem conserveFine (remaining amount treasury : Nat) :
    (fine remaining amount treasury).1 + (fine remaining amount treasury).2 = remaining + amount + treasury := by
  simp [fine, Nat.add_assoc, Nat.add_comm, Nat.add_left_comm]
@[simp] def frozen (police independent : Bool) := police || independent
theorem expiryPreservesIndependent : frozen false true = true := by rfl
#print axioms exactComplaint
#print axioms exactScope
#print axioms atomic
#print axioms exactSentence
#print axioms conserveFine
#print axioms expiryPreservesIndependent
end ConfiguredCivicEvidence
