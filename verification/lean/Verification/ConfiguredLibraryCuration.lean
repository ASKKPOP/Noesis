namespace ConfiguredLibraryCuration
-- P-CURDUTY-01
def authority (term member active grant within : Bool) : Bool := term && member && active && grant && within
theorem electedOnly (t m a g w : Bool) (h : authority t m a g w = true) :
    t = true ∧ m = true ∧ a = true ∧ g = true ∧ w = true := by
  simp [authority, Bool.and_eq_true] at h
  exact ⟨h.1.1.1.1,h.1.1.1.2,h.1.1.2,h.1.2,h.2⟩
-- P-CURDUTY-02
def scopeValid (published exactEntry exactPayload : Bool) : Bool := published && exactEntry && exactPayload
theorem preciseChoice (p e a : Bool) (h : scopeValid p e a = true) :
    p = true ∧ e = true ∧ a = true := by
  simp [scopeValid, Bool.and_eq_true] at h
  exact ⟨h.1.1,h.1.2,h.2⟩
-- P-CURDUTY-03
def acknowledged (owner keyMatches payload result : Bool) : Bool := owner && keyMatches && payload && result
theorem immutable (o k p r : Bool) (h : acknowledged o k p r = true) :
    o = true ∧ k = true ∧ p = true ∧ r = true := by
  simp [acknowledged, Bool.and_eq_true] at h
  exact ⟨h.1.1.1,h.1.1.2,h.1.2,h.2⟩
def effect (prior next : Bool) : Bool := prior || next
theorem duplicate (a b : Bool) : effect (effect a b) b = effect a b := by cases a <;> cases b <;> decide
end ConfiguredLibraryCuration
