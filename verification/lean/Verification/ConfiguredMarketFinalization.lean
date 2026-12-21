namespace ConfiguredMarketFinalization
-- P-PYMARKET-01 / P-RSMARKET-01 / P-PYTYPEBFINAL-01 / P-RSTYPEBFINAL-01
 def authorize (owner current ownSubject exactAuthority : Bool) : Bool := owner && current && ownSubject && exactAuthority
 theorem approvedExact (o c s g : Bool) (h : authorize o c s g = true) :
     o = true ∧ c = true ∧ s = true ∧ g = true := by
   simp [authorize, Bool.and_eq_true] at h
   exact ⟨h.1.1.1,h.1.1.2,h.1.2,h.2⟩
-- P-PYMARKET-01 / P-RSMARKET-01 / P-PYTYPEBFINAL-01 / P-RSTYPEBFINAL-01
 def acknowledge (scope key subject authority floor : Bool) : Bool := scope && key && subject && authority && floor
 theorem receiptBound (s k a g f : Bool) (h : acknowledge s k a g f = true) :
     s = true ∧ k = true ∧ a = true ∧ g = true ∧ f = true := by
   simp [acknowledge, Bool.and_eq_true] at h
   exact ⟨h.1.1.1.1,h.1.1.1.2,h.1.1.2,h.1.2,h.2⟩
 def effect (prior eligible : Bool) : Bool := prior || eligible
 theorem oneEffect (p e : Bool) : effect (effect p e) e = effect p e := by
   cases p <;> cases e <;> decide
end ConfiguredMarketFinalization
