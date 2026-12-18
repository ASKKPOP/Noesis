namespace GoalBallotReveal

structure Ballot where
  choice : Nat
  nonce : Nat
  deriving DecidableEq, Repr

inductive Observed where
  | openPhase | reveal | gone | failed
  deriving DecidableEq, Repr

structure Held where
  ballot : Option Ballot
  disk : Option Ballot
  memoryOnly : Bool
  token : Option Nat
  deriving DecidableEq, Repr

-- The reservation is the local linearization point. The actual Grid phase
-- may advance before the HTTP request is accepted.
def reserve (state : Held) (snapshot : Ballot) (fresh : Observed)
    (newToken : Nat) : Option Held :=
  if fresh = .reveal ∧ state.ballot = some snapshot ∧
      (state.memoryOnly = true ∨ state.disk = some snapshot) ∧ state.token = none
  then some { state with token := some newToken } else none

-- P-GOALREVEAL-01
theorem reservation_requires_exact (state next : Held) (snapshot : Ballot)
    (fresh : Observed) (newToken : Nat) (h : reserve state snapshot fresh newToken = some next) :
    fresh = .reveal ∧ state.ballot = some snapshot ∧
      (state.memoryOnly = true ∨ state.disk = some snapshot) ∧
      state.token = none ∧ next.token = some newToken := by
  unfold reserve at h
  split at h
  · rename_i valid
    injection h with heq
    subst next
    exact ⟨valid.1, valid.2.1, valid.2.2.1, valid.2.2.2, rfl⟩
  · contradiction

-- Keep other state fields while conditionally removing the exact ballot.
-- Persistence is a separate operation and can fail.
def forgetIf (state : Held) (snapshot : Ballot) (permitted : Bool) : Held :=
  if permitted = true ∧ state.ballot = some snapshot
  then { state with ballot := none } else state

def absent (state : Held) (snapshot : Ballot) : Held :=
  forgetIf state snapshot (decide (state.token = none))

def acknowledge (state : Held) (snapshot : Ballot) (token : Nat) (accepted : Bool) : Held :=
  let owned := decide (state.token = some token)
  forgetIf state snapshot (accepted && owned)

def release (state : Held) (token : Nat) : Held :=
  if state.token = some token then { state with token := none } else state

-- P-GOALREVEAL-02
theorem absent_preserves_replacement (state : Held) (snapshot : Ballot)
    (h : state.ballot ≠ some snapshot ∨ state.token ≠ none) :
    absent state snapshot = state := by
  rcases h with h | h <;> simp [absent, forgetIf, h]

theorem response_preserves_replacement (state : Held) (snapshot : Ballot)
    (token : Nat) (accepted : Bool)
    (h : state.ballot ≠ some snapshot ∨ state.token ≠ some token ∨ accepted = false) :
    (acknowledge state snapshot token accepted).ballot = state.ballot := by
  rcases h with h | h | h
  · simp [acknowledge, forgetIf, h]
  · simp [acknowledge, forgetIf, h]
  · simp [acknowledge, forgetIf, h]

theorem response_preserves_other_token (state : Held) (snapshot : Ballot)
    (token : Nat) (accepted : Bool) (h : state.token ≠ some token) :
    acknowledge state snapshot token accepted = state := by
  simp [acknowledge, forgetIf, h]

theorem release_preserves_other_token (state : Held) (token : Nat)
    (h : state.token ≠ some token) : release state token = state := by
  simp [release, h]

theorem matching_response_removes (state : Held) (snapshot : Ballot)
    (token : Nat) (h : state.token = some token) (b : state.ballot = some snapshot) :
    (acknowledge state snapshot token true).ballot = none := by
  simp [acknowledge, forgetIf, h, b]

#print axioms reservation_requires_exact
#print axioms absent_preserves_replacement
#print axioms response_preserves_replacement
#print axioms response_preserves_other_token
#print axioms release_preserves_other_token
#print axioms matching_response_removes
end GoalBallotReveal
