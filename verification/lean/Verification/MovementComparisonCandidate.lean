namespace MovementComparisonCandidate
-- P-MOVPLAN-01 / P-MOVGRID-01
 def allowed (consent scope source : Bool) (wei moves ticks required : Nat) : Bool :=
   consent && scope && source && decide (wei = 0 ∧ 1 ≤ moves ∧ required ≤ ticks)
 theorem exactScopeBudget (c s x : Bool) (w m t r : Nat) (h : allowed c s x w m t r = true) :
     c = true ∧ s = true ∧ x = true ∧ w = 0 ∧ 1 ≤ m ∧ r ≤ t := by
   simp [allowed, Bool.and_eq_true] at h
   exact ⟨h.1.1.1,h.1.1.2,h.1.2,h.2.1,h.2.2.1,h.2.2.2⟩
-- P-MOVPLAN-02 / P-MOVGRID-02
 def acknowledged (reserved effect auditable scopeOk : Bool) : Bool := reserved && effect && auditable && scopeOk
 theorem realEffect (r e a s : Bool) (h : acknowledged r e a s = true) :
     r = true ∧ e = true ∧ a = true ∧ s = true := by
   simp [acknowledged, Bool.and_eq_true] at h
   exact ⟨h.1.1.1,h.1.1.2,h.1.2,h.2⟩
 def consume (old receipt : Bool) : Bool := old || receipt
 theorem onceOnly (a b : Bool) : consume (consume a b) b = consume a b := by
   cases a <;> cases b <;> decide
end MovementComparisonCandidate
