namespace GridWorkCas
-- P-GRIDWORKCAS-01
@[simp] def allowed (role version hash : Bool) : Bool := role && version && hash

theorem exactRoleVersionHash (role version hash : Bool) (h : allowed role version hash = true) :
    role = true ∧ version = true ∧ hash = true := by
  simp [allowed, Bool.and_eq_true] at h
  exact ⟨h.1.1, h.1.2, h.2⟩

-- P-GRIDWORKCAS-02
@[simp] def commit (effect receipt used allowed : Bool) : Bool × Bool :=
    if !used && allowed then (true,true) else (effect,receipt)
theorem paired (effect receipt used permit : Bool) (h : effect = receipt) :
    (commit effect receipt used permit).1 = (commit effect receipt used permit).2 := by
  subst receipt
  cases used <;> cases permit <;> rfl

-- P-GRIDWORKCAS-03
@[simp] def bootMatches (epoch origin start deadline : Bool) : Bool := epoch && origin && start && deadline

theorem exactClockBoot (epoch origin start deadline : Bool) (h : bootMatches epoch origin start deadline = true) :
    epoch = true ∧ origin = true ∧ start = true ∧ deadline = true := by
  simp [bootMatches, Bool.and_eq_true] at h
  exact ⟨h.1.1.1, h.1.1.2, h.1.2, h.2⟩

#print axioms exactRoleVersionHash
#print axioms paired
#print axioms exactClockBoot
end GridWorkCas
