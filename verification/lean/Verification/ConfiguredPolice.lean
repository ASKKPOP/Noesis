namespace ConfiguredPolice
-- P-POLCONFIG-01
 def authorized (role eligible current exactSource : Bool) : Bool := role && eligible && current && exactSource
 theorem currentAuthority (r e c s : Bool) (h : authorized r e c s = true) :
     r = true ∧ e = true ∧ c = true ∧ s = true := by
   simp [authorized, Bool.and_eq_true] at h
   exact ⟨h.1.1.1,h.1.1.2,h.1.2,h.2⟩
-- P-POLCONFIG-02
 def acknowledge (civic key source floor : Bool) : Bool := civic && key && source && floor
 theorem immutableReceipt (c k s f : Bool) (h : acknowledge c k s f = true) :
     c = true ∧ k = true ∧ s = true ∧ f = true := by
   simp [acknowledge, Bool.and_eq_true] at h
   exact ⟨h.1.1.1,h.1.1.2,h.1.2,h.2⟩
 def apply (already : Bool) (eligible : Bool) : Bool := already || eligible
 theorem noDuplicate (a b : Bool) : apply (apply a b) b = apply a b := by
   cases a <;> cases b <;> decide
end ConfiguredPolice
