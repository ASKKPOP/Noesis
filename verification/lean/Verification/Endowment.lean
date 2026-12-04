/-
Endowing a Type B moves the Grid's own wei out of the civic treasury (2026-12-04, D-MONEY-01:
no internal mint). P-ENDOW-01, -02, -03.

  grid/src/typeb/endowment.ts   `planEndowment`

Same branch order as the code: refuse when the civic treasury holds less than the amount;
otherwise the civic treasury pays the amount, the Type B receives it (0 when it had no row),
and the Type B is active. Wei is a natural number. The amount is positive (the code throws on
anything else). Nothing is bounded.
-/

namespace Endowment

structure Plan where
  civicAfter : Nat
  typeBAfter : Nat

/-- `planEndowment`: `none` is `{ ok: false, reason: 'insufficient_treasury_wei' }`.
The status is always `active` on success, so it is not modelled. -/
def plan (civic typeB amount : Nat) : Option Plan :=
  if civic < amount then none
  else some { civicAfter := civic - amount, typeBAfter := typeB + amount }

/-- P-ENDOW-01: an accepted endowment creates and destroys no wei. -/
theorem conserves (civic typeB amount : Nat) (p : Plan)
    (h : plan civic typeB amount = some p) :
    p.civicAfter + p.typeBAfter = civic + typeB := by
  unfold plan at h
  split at h
  · cases h
  · rename_i hlt
    cases h
    simp only
    omega

/-- P-ENDOW-02: refused exactly when the civic treasury holds less than the amount. -/
theorem refused_iff (civic typeB amount : Nat) :
    plan civic typeB amount = none ↔ civic < amount := by
  unfold plan
  split <;> simp_all

/-- P-ENDOW-02: an accepted endowment never takes more than the civic treasury holds. -/
theorem covered (civic typeB amount : Nat) (p : Plan)
    (h : plan civic typeB amount = some p) :
    amount ≤ civic ∧ p.civicAfter + amount = civic := by
  unfold plan at h
  split at h
  · cases h
  · rename_i hlt
    cases h
    simp only
    omega

/-- P-ENDOW-03: the Type B receives exactly the amount. -/
theorem exact (civic typeB amount : Nat) (p : Plan)
    (h : plan civic typeB amount = some p) :
    p.typeBAfter = typeB + amount := by
  unfold plan at h
  split at h
  · cases h
  · cases h; rfl

end Endowment

#print axioms Endowment.conserves
#print axioms Endowment.refused_iff
#print axioms Endowment.covered
#print axioms Endowment.exact
