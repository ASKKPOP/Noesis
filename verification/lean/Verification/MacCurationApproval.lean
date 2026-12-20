namespace MacCurationApproval
-- P-MACCUR-01
@[simp] def allowed (reviewed current validAction : Bool) : Bool := reviewed && current && validAction
theorem approvalRequiresReview (reviewed current validAction : Bool) (h : allowed reviewed current validAction = true) :
    reviewed = true ∧ current = true ∧ validAction = true := by
  simp [allowed, Bool.and_eq_true] at h
  exact ⟨h.1.1,h.1.2,h.2⟩
#print axioms approvalRequiresReview
end MacCurationApproval
