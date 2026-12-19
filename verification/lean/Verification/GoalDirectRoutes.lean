namespace GoalDirectRoutes

inductive Method where
  | get | head | write
  deriving DecidableEq, Repr

structure Route where
  identity : Nat
  method : Method
  -- Membership in the route-class table, even when a handler is not mounted.
  registered : Bool
  offerable : Bool
  catalog : Bool
  effectfulRead : Bool
  policy : Nat
  deriving DecidableEq, Repr

structure Review where
  identity : Nat
  policy : Nat
  classification : Nat
  deriving DecidableEq, Repr

def frontier (route : Route) : Bool :=
  route.registered && route.offerable && !route.catalog &&
    (route.method == .write || route.effectfulRead)

def check (route : Route) (reviews : List Review) : Bool :=
  let matched := reviews.filter (fun review => decide (review.identity = route.identity))
  (!route.effectfulRead || (route.method == .get && frontier route)) &&
  (if frontier route then
    match matched with
    | [review] => decide (review.policy = route.policy)
    | _ => false
  else matched.isEmpty)

-- P-GOALDIRECT-01
theorem exact_frontier (route : Route) (reviews : List Review)
    (accepted : check route reviews = true) (eligible : frontier route = true) :
    ∃ review, reviews.filter (fun row => decide (row.identity = route.identity)) = [review] ∧
      review.policy = route.policy := by
  simp only [check, eligible, if_true, Bool.and_eq_true] at accepted
  cases hr : reviews.filter (fun review => decide (review.identity = route.identity)) with
  | nil => simp [hr] at accepted
  | cons row rest =>
    cases rest with
    | nil =>
      have hp : row.policy = route.policy := by
        simpa [hr] using accepted.2
      exact ⟨row, rfl, hp⟩
    | cons other tail => simp [hr] at accepted

theorem no_row_outside_frontier (route : Route) (reviews : List Review)
    (accepted : check route reviews = true) (outside : frontier route = false) :
    reviews.filter (fun row => decide (row.identity = route.identity)) = [] := by
  have h : route.effectfulRead = false ∧ ∀ row ∈ reviews, row.identity ≠ route.identity := by
    simpa [check, outside] using accepted
  simpa using h.2

def disposition (identity policy : Nat) (reviews : List Review) : Option Nat :=
  match reviews.filter (fun row => decide (row.identity = identity)) with
  | [row] => if row.policy = policy then some row.classification else none
  | _ => none

-- P-GOALDIRECT-02
theorem candidate_exact (identity policy : Nat) (reviews : List Review) (candidate : Nat)
    (accepted : disposition identity policy reviews = some candidate) :
    ∃ row, reviews.filter (fun entry => decide (entry.identity = identity)) = [row] ∧
      row.policy = policy ∧ row.classification = candidate := by
  cases hr : reviews.filter (fun row => decide (row.identity = identity)) with
  | nil => simp [disposition, hr] at accepted
  | cons row rest =>
    cases rest with
    | nil =>
      by_cases valid : row.policy = policy
      · exact ⟨row, rfl, valid, by simpa [disposition, hr, valid] using accepted⟩
      · simp [disposition, hr, valid] at accepted
    | cons other tail => simp [disposition, hr] at accepted

#print axioms exact_frontier
#print axioms no_row_outside_frontier
#print axioms candidate_exact
end GoalDirectRoutes
