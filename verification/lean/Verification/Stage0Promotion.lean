namespace Stage0Promotion
-- P-PAIRPROMO-01: only the original exact protected preparation may be promoted.
def promote (isProtected sameArtifact complete pinned : Bool) := isProtected && sameArtifact && complete && pinned

theorem exactPromotion (p e c k : Bool) (h : promote p e c k = true) :
    p = true ∧ e = true ∧ c = true ∧ k = true := by
  simp [promote, Bool.and_assoc] at h
  exact h
#print axioms exactPromotion
end Stage0Promotion
