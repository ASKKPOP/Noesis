namespace GoalRouteRegistration

inductive Kind where
  | ordinary | head | cors | disabledAdmin
  deriving DecidableEq, Repr

structure Route where
  kind : Kind
  constrained : Bool
  classReview : Bool
  policyReview : Bool
  headMarker : Bool
  getMatches : Bool
  getClass : Bool
  getPolicy : Bool
  deriving DecidableEq, Repr

def accepted (r : Route) : Bool :=
  !r.constrained &&
    (match r.kind with
    | .cors | .disabledAdmin => !r.classReview && !r.policyReview
    | .head => r.headMarker && r.getMatches && r.getClass && r.getPolicy &&
        !r.classReview && !r.policyReview
    | .ordinary => r.classReview && r.policyReview)

-- P-GOALREG-01
theorem ordinary_reviewed (r : Route) (kind : r.kind = .ordinary) (ok : accepted r = true) :
    r.classReview = true ∧ r.policyReview = true ∧ r.constrained = false := by
  simp [accepted, kind] at ok
  exact ⟨ok.2.1, ok.2.2, ok.1⟩

theorem infrastructure_unchanged (r : Route) (kind : r.kind = .cors ∨ r.kind = .disabledAdmin)
    (ok : accepted r = true) : r.classReview = false ∧ r.policyReview = false := by
  rcases kind with h | h <;> simp [accepted, h] at ok <;> exact ok.2

-- P-GOALREG-02
theorem matching_head (r : Route) (kind : r.kind = .head) (ok : accepted r = true) :
    r.headMarker = true ∧ r.getMatches = true ∧ r.getClass = true ∧ r.getPolicy = true ∧
    r.classReview = false ∧ r.policyReview = false ∧ r.constrained = false := by
  simp [accepted, kind] at ok
  rcases ok with ⟨hc, ⟨⟨⟨⟨⟨hm, hsame⟩, hgc⟩, hgp⟩, hcr⟩, hpr⟩⟩
  exact ⟨hm, hsame, hgc, hgp, hcr, hpr, hc⟩

#print axioms ordinary_reviewed
#print axioms infrastructure_unchanged
#print axioms matching_head
end GoalRouteRegistration
