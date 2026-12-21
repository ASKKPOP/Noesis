namespace MarketFinalizationTransactions
-- P-MKTCAS-01 / P-TYPEBFINAL-01: exact scope and current authority are necessary.
def authorize (own standing exact eligible approved : Bool) : Bool := own && standing && exact && eligible && approved
theorem authority (o s e l a : Bool) (h : authorize o s e l a = true) : o = true ∧ s = true ∧ e = true ∧ l = true ∧ a = true := by
  simp [authorize, Bool.and_eq_true] at h
  exact ⟨h.1.1.1.1,h.1.1.1.2,h.1.1.2,h.1.2,h.2⟩
-- P-MKTCAS-02: integer settlement conserves the complete held escrow.
theorem conserve (amount fee zone : Nat) (h : fee + zone ≤ amount) : amount - (fee + zone) + fee + zone = amount := by omega
-- P-MKTCAS-02 / P-TYPEBFINAL-02: effect and immutable receipt share one commit.
def commit (admitted : Bool) : Bool × Bool := (admitted,admitted)
theorem atomic (ok : Bool) : (commit ok).1 = (commit ok).2 := by rfl
def once (previous admitted : Bool) : Bool := previous || admitted
theorem idempotent (p a : Bool) : once (once p a) a = once p a := by cases p <;> cases a <;> decide
end MarketFinalizationTransactions
