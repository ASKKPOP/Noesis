namespace MacActivityCandidateApproval
-- P-MACCOMP-01: current authenticated scope, active task, known deadline, resource and evidence constraints.
def eligible (scope task known budget evidence : Bool) : Bool :=
  scope && task && known && budget && evidence

theorem scopeCurrent (s t k b e : Bool) (h : eligible s t k b e = true) :
    s = true ∧ t = true ∧ k = true ∧ b = true ∧ e = true := by
  simpa [eligible, Bool.and_assoc] using h

-- P-MACCOMP-02: explicit public consent and the same reviewed projection.
def confirm (current consent exactPreview : Bool) : Bool := current && consent && exactPreview

theorem exactConsent (s c p : Bool) (h : confirm s c p = true) :
    s = true ∧ c = true ∧ p = true := by
  simpa [confirm, Bool.and_assoc] using h
end MacActivityCandidateApproval
