namespace CommunityScopedReceipt
-- P-COMMFEED-01
@[simp] def mayAccess (active member exactScope : Bool) : Bool := active && member && exactScope

theorem scopedFeed (active member scope : Bool) (h : mayAccess active member scope = true) :
    active = true ∧ member = true ∧ scope = true := by
  simp [mayAccess, Bool.and_eq_true] at h
  exact ⟨h.1.1, h.1.2, h.2⟩

-- P-COMMJOIN-01
@[simp] def mayJoin (eligible active free exact alreadyJoined usedDay : Bool) : Bool :=
  eligible && active && free && exact && !alreadyJoined && !usedDay

theorem freeExactUnused (eligible active free exact joined day : Bool) (h : mayJoin eligible active free exact joined day = true) :
    eligible = true ∧ active = true ∧ free = true ∧ exact = true ∧ joined = false ∧ day = false := by
  simp [mayJoin, Bool.and_eq_true] at h
  exact ⟨h.1.1.1.1.1, h.1.1.1.1.2, h.1.1.1.2, h.1.1.2, h.1.2, h.2⟩

theorem noSecondJoin (eligible active free exact joined : Bool) : mayJoin eligible active free exact joined true = false := by
  simp [mayJoin]

#print axioms scopedFeed
#print axioms freeExactUnused
#print axioms noSecondJoin
end CommunityScopedReceipt
