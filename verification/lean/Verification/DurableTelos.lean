namespace DurableTelos

-- P-DURTELOS-01: append preserves the previous ordered identity sequence.
theorem append_preserves (old : List Nat) (new : Nat) : (old ++ [new]).take old.length = old := by
  simp

-- P-DURTELOS-02: stale revisions are rejected.
def commit (stored expected : Nat) : Option Nat :=
  if stored = expected then some (stored + 1) else none

theorem stale_rejected (stored expected : Nat) (h : stored ≠ expected) : commit stored expected = none := by
  simp [commit, h]

-- P-DURTELOS-03: ambiguous history has no bound identity.
def bindGoal (candidates : List Nat) : Option Nat :=
  match candidates with
  | [id] => some id
  | _ => none

theorem ambiguous_rejected (a b : Nat) (rest : List Nat) : bindGoal (a :: b :: rest) = none := by rfl
-- P-DURTELOS-04: once an exact request is recorded, the replay outcome is independent of the current revision.
def replay (saved command result _current : Nat) : Option Nat :=
  if saved = command then some result else none

theorem replay_original (saved command result current : Nat) (h : saved = command) :
    replay saved command result current = some result := by simp [replay, h]

theorem changed_reuse_rejected (saved command result current : Nat) (h : saved ≠ command) :
    replay saved command result current = none := by simp [replay, h]
#print axioms replay_original
#print axioms changed_reuse_rejected
#print axioms append_preserves
#print axioms stale_rejected
#print axioms ambiguous_rejected
end DurableTelos
