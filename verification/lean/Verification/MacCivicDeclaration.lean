namespace MacCivicDeclaration
-- P-MACCIVIC-01: exact owner-reviewed source and current authority.
def grant (actor revision active exact permitted : Bool) := actor && revision && active && exact && permitted

theorem exactGrant (a r x e p : Bool) (h : grant a r x e p = true) :
    a = true ∧ r = true ∧ x = true ∧ e = true ∧ p = true := by
  simp [grant, Bool.and_assoc] at h
  exact h

#print axioms exactGrant
end MacCivicDeclaration
