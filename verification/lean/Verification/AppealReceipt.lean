namespace AppealReceipt
-- P-APPEALCAS-01
@[simp] def authorized (own active convicted exact : Bool) : Bool := own && active && convicted && exact
theorem mustBeOwnExactConviction (own active convicted exact : Bool) (h : authorized own active convicted exact = true) :
    own = true ∧ active = true ∧ convicted = true ∧ exact = true := by
  simp [authorized, Bool.and_eq_true] at h
  exact ⟨h.1.1.1,h.1.1.2,h.1.2,h.2⟩
-- P-APPEALCAS-01: the statutory appeal requires active registration, independent of freeze standing.
theorem frozenOwnAppeal (_frozen : Bool) : authorized true true true true = true := by rfl
-- P-APPEALCAS-02
@[simp] def commit (ok : Bool) : Bool × Bool × Bool := (ok,ok,ok)
theorem atomic (ok : Bool) : (commit ok).1 = (commit ok).2.1 ∧ (commit ok).2.1 = (commit ok).2.2 := by
  simp [commit]
#print axioms mustBeOwnExactConviction
#print axioms frozenOwnAppeal
#print axioms atomic
end AppealReceipt
