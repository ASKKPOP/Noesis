namespace ConfiguredAppealBrain
-- P-PYAPPEAL-01 / P-RSAPPEAL-01 / P-MACAPPEAL-01
 def authorize (owner current ownSanction exactGrounds : Bool) : Bool := owner && current && ownSanction && exactGrounds
 theorem approvedExact (o c s g : Bool) (h : authorize o c s g = true) :
     o = true ∧ c = true ∧ s = true ∧ g = true := by
   simp [authorize, Bool.and_eq_true] at h
   exact ⟨h.1.1.1,h.1.1.2,h.1.2,h.2⟩
-- P-PYAPPEAL-02 / P-RSAPPEAL-02
 def acknowledge (scope key sanction grounds floor : Bool) : Bool := scope && key && sanction && grounds && floor
 theorem receiptBound (s k a g f : Bool) (h : acknowledge s k a g f = true) :
     s = true ∧ k = true ∧ a = true ∧ g = true ∧ f = true := by
   simp [acknowledge, Bool.and_eq_true] at h
   exact ⟨h.1.1.1.1,h.1.1.1.2,h.1.1.2,h.1.2,h.2⟩
 def effect (prior eligible : Bool) : Bool := prior || eligible
 theorem oneEffect (p e : Bool) : effect (effect p e) e = effect p e := by
   cases p <;> cases e <;> decide
end ConfiguredAppealBrain
