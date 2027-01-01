namespace SafeSkill

structure Store where
  head : Nat
  reports : Nat
  deriving DecidableEq

inductive Action where
  | omitted | create | revise | restore | outcome

-- Head zero is absent. A marker can come from any persisted text field.
def write (s : Store) (op : Action) (marked : Bool) (expected : Nat) : Store :=
  if marked then s
  else match op with
    | .omitted | .create => if s.head = 0 then { s with head := 1 } else s
    | .revise | .restore =>
        let required := match op with | .restore => 2 | _ => 1
        if s.head ≥ required ∧ expected = s.head then { s with head := s.head + 1 } else s
    | .outcome =>
        if expected > 0 ∧ expected ≤ s.head then { s with reports := s.reports + 1 } else s

-- P-SKSAFE-01
theorem rejectMarker (s : Store) (op : Action) (expected : Nat) :
    write s op true expected = s := by
  simp [write]

theorem createOnly (s : Store) (expected : Nat) (existsAlready : s.head > 0) :
    write s .create false expected = s ∧ write s .omitted false expected = s := by
  simp [write, Nat.ne_of_gt existsAlready]

theorem freshCreate (n : Nat) :
    (write ⟨0, 0⟩ .create false n).head = 1 ∧ (write ⟨0, 0⟩ .omitted false n).head = 1 := by
  simp [write]

theorem staleRejected (s : Store) (n : Nat) (stale : n ≠ s.head) :
    write s .revise false n = s ∧ write s .restore false n = s := by
  simp [write, stale]

#print axioms rejectMarker
#print axioms createOnly
#print axioms freshCreate
#print axioms staleRejected
end SafeSkill
