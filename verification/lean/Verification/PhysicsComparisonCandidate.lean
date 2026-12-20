namespace PhysicsComparisonCandidate
-- P-GRIDPLAN-01 / P-GRIDPHYS-01
 def eligible (owner publicSpec scope goal budget : Bool) : Bool := owner && publicSpec && scope && goal && budget
 theorem priorAuthority (o p s g b : Bool) (h : eligible o p s g b = true) :
     o = true ∧ p = true ∧ s = true ∧ g = true ∧ b = true := by
   simp [eligible, Bool.and_eq_true] at h
   exact ⟨h.1.1.1.1,h.1.1.1.2,h.1.1.2,h.1.2,h.2⟩
-- P-GRIDPLAN-02 / P-GRIDPHYS-02
 def accepted (actor key payload exactTick : Bool) : Bool := actor && key && payload && exactTick
 theorem exactReceipt (a k p t : Bool) (h : accepted a k p t = true) :
     a = true ∧ k = true ∧ p = true ∧ t = true := by
   simp [accepted, Bool.and_eq_true] at h
   exact ⟨h.1.1.1,h.1.1.2,h.1.2,h.2⟩
 def consume (already receipt : Bool) : Bool := already || receipt
 theorem onceOnly (a b : Bool) : consume (consume a b) b = consume a b := by
   cases a <;> cases b <;> decide
end PhysicsComparisonCandidate
