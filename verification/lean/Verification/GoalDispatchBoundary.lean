namespace GoalDispatchBoundary

inductive Origin where
  | planner | obligations | police | court | polis | procurement | work | library | market | registry | governance
  deriving DecidableEq

structure Permit where
  origin : Origin
  owner : Origin
  reviewed : Bool
  exactRoute : Bool
  unambiguousProjection : Bool
  revision : Nat
  projection : Nat

def issue (permit : Permit) : Bool :=
  permit.origin != .planner && permit.origin == permit.owner &&
    permit.reviewed && permit.exactRoute && permit.unambiguousProjection

def send (permit : Permit) (revision projection : Nat) : Bool :=
  issue permit && permit.revision == revision && permit.projection == projection

-- P-GOALBOUND-01
theorem exact_owner (p : Permit) (h : issue p = true) :
    p.origin ≠ .planner ∧ p.origin = p.owner ∧ p.reviewed = true ∧ p.exactRoute = true ∧ p.unambiguousProjection = true := by
  simpa [issue, and_assoc] using h

-- P-GOALBOUND-02
theorem exact_current_projection (p : Permit) (rev candidate : Nat)
    (h : send p rev candidate = true) :
    p.revision = rev ∧ p.projection = candidate := by
  have hh : issue p = true ∧ p.revision = rev ∧ p.projection = candidate := by
    simpa [send, and_assoc] using h
  exact hh.2

theorem revoked_denied (p : Permit) (rev candidate : Nat) (h : p.revision ≠ rev) :
    send p rev candidate = false := by
  simp [send, h]

theorem changed_projection_denied (p : Permit) (rev candidate : Nat)
    (h : p.projection ≠ candidate) : send p rev candidate = false := by
  simp [send, h]

theorem planner_denied (p : Permit) (h : p.origin = .planner) :
    issue p = false := by
  simp [issue, h]

-- P-GOALBOUND-03
theorem ambiguous_denied (p : Permit) (rev candidate : Nat) (h : p.unambiguousProjection = false) :
    send p rev candidate = false := by
  simp [send, issue, h]

#print axioms ambiguous_denied
#print axioms exact_owner
#print axioms exact_current_projection
#print axioms revoked_denied
#print axioms changed_projection_denied
#print axioms planner_denied
end GoalDispatchBoundary
