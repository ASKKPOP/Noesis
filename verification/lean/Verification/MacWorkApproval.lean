namespace MacWorkApproval
-- P-MACWORK-01: the preview permits only exact current scope and public fields.
def preview (scope role fields : Bool) : Bool := scope && role && fields
theorem exactPreview (s r f : Bool) (h : preview s r f = true) :
    s = true ∧ r = true ∧ f = true := by
  simp [preview, Bool.and_eq_true] at h
  exact ⟨h.1.1,h.1.2,h.2⟩

def submit (previewValid confirmed exact : Bool) : Bool := previewValid && confirmed && exact
theorem exactSubmission (p c e : Bool) (h : submit p c e = true) : p = true ∧ c = true ∧ e = true := by
  simp [submit, Bool.and_eq_true] at h
  exact ⟨h.1.1,h.1.2,h.2⟩

#print axioms exactPreview
#print axioms exactSubmission
end MacWorkApproval
