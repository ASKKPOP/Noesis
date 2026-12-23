namespace ActivityRole

-- P-ACTROLE-01. Inputs are classified DIDs and the exact Grid registry lookup.
inductive Actor where
  | founding | portal | human | invalid

inductive Civic where
  | member | human | invalid

inductive Registration where
  | active | revoked | missing

-- none means a malformed freeze flag. some true still permits inspection.
def known : Civic → Actor → Registration → Option Bool → Bool
  | .member, .founding, .active, some _ => true
  | .member, .portal, .active, some _ => true
  | _, _, _, _ => false

def eligible (c : Civic) (a : Actor) (r : Registration) (freeze : Option Bool)
    (standing allowed : Bool) : Bool :=
  known c a r freeze && freeze == some false && standing && allowed

theorem recognized_iff (c : Civic) (a : Actor) (r : Registration) (f : Option Bool) :
    known c a r f = true ↔
      c = .member ∧ (a = .founding ∨ a = .portal) ∧ r = .active ∧ f ≠ none := by
  cases c <;> cases a <;> cases r <;> cases f <;> simp [known]

theorem both_forms (c : Civic) (r : Registration) (f : Option Bool) (standing allowed : Bool) :
    eligible c .founding r f standing allowed = eligible c .portal r f standing allowed := by
  cases c <;> cases r <;> cases f <;> rfl

-- Physics uses allowed = true. Movement supplies its separate action checks.
theorem eligibility_iff (c : Civic) (a : Actor) (r : Registration) (f : Option Bool)
    (standing allowed : Bool) :
    eligible c a r f standing allowed = true ↔
      ((known c a r f = true ∧ f = some false) ∧ standing = true) ∧ allowed = true := by
  simp only [eligible, Bool.and_eq_true, beq_iff_eq]

#print axioms recognized_iff
#print axioms both_forms
#print axioms eligibility_iff

end ActivityRole
