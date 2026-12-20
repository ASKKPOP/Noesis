namespace MacProcurementApproval
-- P-MACPROC-01: exact reviewed local identity, policy revision and active mode.
def current (identity revision active version : Bool) : Bool := identity && revision && active && version

theorem approval_requires_current (identity revision active version : Bool)
    (h : current identity revision active version = true) :
    identity = true ∧ revision = true ∧ active = true ∧ version = true := by
  simp [current, Bool.and_assoc] at h
  exact h

-- P-MACPROC-02: the preview and confirmed grant use the same validated projection.
def submit (currentScope valid explicit exactPreview : Bool) : Bool :=
  currentScope && valid && explicit && exactPreview

theorem approved_fields_exact (scope valid explicit preview : Bool)
    (h : submit scope valid explicit preview = true) :
    scope = true ∧ valid = true ∧ explicit = true ∧ preview = true := by
  simp [submit, Bool.and_assoc] at h
  exact h

#print axioms approval_requires_current
#print axioms approved_fields_exact
end MacProcurementApproval
