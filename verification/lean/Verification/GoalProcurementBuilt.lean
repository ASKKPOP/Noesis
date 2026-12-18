namespace GoalProcurementBuilt

structure Card where
  own : Bool
  parcel : Bool
  active : Bool
  returned : Bool
  hash : Nat
  deriving DecidableEq

def eligible (c : Card) (expected : Nat) : Bool :=
  c.own && c.parcel && c.active && !c.returned && decide (c.hash = expected)

def commit (c : Card) (expected : Nat) : Card :=
  if eligible c expected then {c with active := false} else c

-- P-GOALBUILD-01: every changed card had all the current authority and identity facts.
theorem exact_commit (c : Card) (expected : Nat) (h : commit c expected ≠ c) :
    c.own = true ∧ c.parcel = true ∧ c.active = true ∧ c.returned = false ∧ c.hash = expected := by
  simp [commit] at h
  have eligibleFacts : eligible c expected = true := by
    by_cases e : eligible c expected = true
    · exact e
    · simp [e] at h
  simpa [eligible, Bool.and_eq_true, and_assoc] using eligibleFacts

-- P-GOALBUILD-02: retrying an accepted version cannot change the card again.
theorem retry_idempotent (c : Card) (expected : Nat) :
    commit (commit c expected) expected = commit c expected := by
  by_cases h : eligible c expected = true
  · simp only [commit, h, if_true]
    simp [eligible]
  · simp [commit, h]

-- A return permanently invalidates the first-round conditional operation.
theorem returned_rejected (c : Card) (expected : Nat) (h : c.returned = true) :
    commit c expected = c := by
  simp [commit, eligible, h]

def acknowledge (observedBuilt exactCard successReply exactReply : Bool) : Bool :=
  (observedBuilt && exactCard) || (successReply && exactReply)

-- P-GOALBUILD-02: a malformed or uncertain receipt never establishes successful completion.
theorem ack_requires_exact (observedBuilt exactCard successReply exactReply : Bool)
    (h : acknowledge observedBuilt exactCard successReply exactReply = true) :
    (observedBuilt = true ∧ exactCard = true) ∨ (successReply = true ∧ exactReply = true) := by
  simpa [acknowledge] using h

end GoalProcurementBuilt
