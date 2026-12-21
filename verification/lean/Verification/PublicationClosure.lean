namespace PublicationClosure
-- P-GOALPUBCLOSE-01
def withdrawAllowed (sender exact revision approved : Bool) : Bool :=
 sender && exact && revision && approved
theorem mismatched_denied (s r a : Bool) : withdrawAllowed s false r a = false := by
 simp [withdrawAllowed]
theorem foreign_denied (e r a : Bool) : withdrawAllowed false e r a = false := by
 simp [withdrawAllowed]
def withdrawal (posted : Bool) (revision : Nat) (allowed : Bool) : Bool × Nat :=
 (posted, if allowed then revision+1 else revision)
theorem prior_receipt_preserved (p a : Bool) (r : Nat) : (withdrawal p r a).1 = p := by
 simp [withdrawal]
theorem already_revoked_no_revision (p : Bool) (r : Nat) : withdrawal p r false = (p,r) := by
 simp [withdrawal]
-- P-GOALPUBCLOSE-02
def closureAllowed (ready pending currentScope exact revoked : Bool) : Bool :=
 ready && pending && currentScope && exact && revoked
theorem stale_scope_denied (r p e v : Bool) : closureAllowed r p false e v = false := by
 simp [closureAllowed]
theorem approved_receipt_denied (r p s e : Bool) : closureAllowed r p s e false = false := by
 simp [closureAllowed]
theorem inactive_denied (p s e v : Bool) : closureAllowed false p s e v = false := by
 simp [closureAllowed]
#print axioms mismatched_denied
#print axioms foreign_denied
#print axioms prior_receipt_preserved
#print axioms already_revoked_no_revision
#print axioms stale_scope_denied
#print axioms approved_receipt_denied
#print axioms inactive_denied
end PublicationClosure
