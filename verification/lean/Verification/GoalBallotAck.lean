namespace GoalBallotAck

inductive FieldValue where
  | string (value : String)
  | other
  deriving DecidableEq, Repr

structure Field where
  key : String
  value : FieldValue
  deriving DecidableEq, Repr

-- This is the parsed-response abstraction. JSON syntax and preservation of
-- duplicate members are checked on the actual Rust parser by generated tests.
inductive Body where
  | object (fields : List Field)
  | invalid | array | scalar
  deriving DecidableEq, Repr

def expected : Field := ⟨"error", .string "already_revealed"⟩

def acknowledges (status : Nat) (body : Body) : Bool :=
  if 200 ≤ status ∧ status < 300 then true
  else if status = 409 then
    match body with
    | .object [field] => decide (field = expected)
    | _ => false
  else false

-- P-GOALACK-01
theorem exact_ack (status : Nat) (body : Body) :
    acknowledges status body = true ↔
      (200 ≤ status ∧ status < 300) ∨ (status = 409 ∧ body = .object [expected]) := by
  by_cases success : 200 ≤ status ∧ status < 300
  · simp [acknowledges, success]
  · by_cases conflict : status = 409
    · simp [acknowledges, success, conflict]
      cases body with
      | invalid | array | scalar => simp
      | object fields =>
        cases fields with
        | nil => simp
        | cons field rest =>
          cases rest <;> simp
    · simp [acknowledges, success, conflict]

structure Held where
  ballot : Option Nat
  token : Option Nat
  deriving DecidableEq, Repr

def cleanup (state : Held) (original token status : Nat) (body : Body) : Held :=
  if acknowledges status body = true ∧ state.token = some token ∧ state.ballot = some original
  then { state with ballot := none } else state

-- P-GOALACK-02
theorem refusal_preserves (state : Held) (original token status : Nat) (body : Body)
    (refused : acknowledges status body = false) :
    cleanup state original token status body = state := by
  simp [cleanup, refused]

theorem stale_response_preserves (state : Held) (original token status : Nat) (body : Body)
    (stale : state.token ≠ some token ∨ state.ballot ≠ some original) :
    cleanup state original token status body = state := by
  rcases stale with h | h <;> simp [cleanup, h]

theorem exact_response_removes (state : Held) (original token status : Nat) (body : Body)
    (ack : acknowledges status body = true) (owner : state.token = some token)
    (same : state.ballot = some original) :
    (cleanup state original token status body).ballot = none := by
  simp [cleanup, ack, owner, same]

#print axioms exact_ack
#print axioms refusal_preserves
#print axioms stale_response_preserves
#print axioms exact_response_removes
end GoalBallotAck
