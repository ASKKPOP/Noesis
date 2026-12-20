namespace RustConfiguredWork
-- P-RUSTWORK-01: manual owner revision or approved automatic assignment, current scope and role.
def authority (authorized automatic revision current role : Bool) : Bool :=
  authorized && (automatic || revision) && current && role

theorem work_dispatch_requires_authority (a au r c role : Bool)
    (h : authority a au r c role = true) : a = true ∧ (au = true ∨ r = true) ∧ c = true ∧ role = true := by
  simp [authority, Bool.and_assoc] at h
  exact h

-- P-RUSTWORK-02: exact current public evidence; clock work has current boot and monotonic tick.
def publicEvidence (known clock sameBoot monotonic : Bool) : Bool :=
  known && (!clock || (sameBoot && monotonic))

theorem clock_requires_binding (known boot monotonic : Bool)
    (h : publicEvidence known true boot monotonic = true) : known = true ∧ boot = true ∧ monotonic = true := by
  simp [publicEvidence, Bool.and_assoc] at h
  exact h

-- P-RUSTWORK-03: a pending transport can repeat only after exact receipt absence and fresh scope.
def retry (pending ambiguous absent fresh sameKey : Bool) : Bool := pending && ambiguous && absent && fresh && sameKey

theorem retry_is_scoped (p a absent f key : Bool) (h : retry p a absent f key = true) :
    p = true ∧ a = true ∧ absent = true ∧ f = true ∧ key = true := by
  simp [retry, Bool.and_assoc] at h
  exact h

def recover (reserved exact clock : Bool) (floor observed : Nat) : Bool :=
  reserved && exact && (!clock || decide (floor ≤ observed))

theorem recovery_requires_exact (reserved exact clock : Bool) (floor observed : Nat)
    (h : recover reserved exact clock floor observed = true) : reserved = true ∧ exact = true := by
  simp [recover, Bool.and_assoc] at h
  exact ⟨h.1,h.2.1⟩

theorem clock_recovery_monotonic (reserved exact : Bool) (floor observed : Nat)
    (h : recover reserved exact true floor observed = true) : floor ≤ observed := by
  simp [recover, Bool.and_assoc] at h
  exact h.2.2

#print axioms work_dispatch_requires_authority
#print axioms clock_requires_binding
#print axioms retry_is_scoped
#print axioms recovery_requires_exact
#print axioms clock_recovery_monotonic
end RustConfiguredWork
