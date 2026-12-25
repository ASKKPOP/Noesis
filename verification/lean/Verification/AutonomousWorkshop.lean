namespace AutonomousWorkshop

structure Policy where
  id : Nat
  scope : Nat
  active : Bool
  rounds : Nat

structure Pair where
  policy : Nat
  scope : Nat
  movement : Nat
  physics : Nat

-- Committed pairs in the durable ledger. A policy change retains this list.
def spent (id : Nat) (rows : List Pair) : Nat :=
  (rows.filter fun r => r.policy == id).length

def reserve (p : Policy) (r : Pair) (rows : List Pair) : Option (List Pair) :=
  if p.active = true ∧ r.policy = p.id ∧ r.scope = p.scope ∧ spent p.id rows < p.rounds ∧
      r.movement ∉ rows.map Pair.movement ∧ r.physics ∉ rows.map Pair.physics
  then some (r :: rows) else none

-- P-AWORK-01. Successful reservation commits both IDs and one charge.
theorem atomic (p : Policy) (r : Pair) (rows after : List Pair)
    (ok : reserve p r rows = some after) :
    p.active = true ∧ r.policy = p.id ∧ r.scope = p.scope ∧
    after = r :: rows ∧ spent p.id after = spent p.id rows + 1 ∧
    spent p.id after ≤ p.rounds ∧
    r.movement ∉ rows.map Pair.movement ∧ r.physics ∉ rows.map Pair.physics := by
  unfold reserve at ok
  split at ok
  · rename_i valid
    obtain ⟨active, current, scope, room, move, check⟩ := valid
    have inserted := Option.some.inj ok
    subst after
    have charge : spent p.id (r :: rows) = spent p.id rows + 1 := by
      simp [spent, current]
    exact ⟨active, current, scope, rfl, charge, by omega, move, check⟩
  · contradiction

theorem stale (p : Policy) (r : Pair) (rows : List Pair)
    (bad : p.active = false ∨ r.policy ≠ p.id ∨ r.scope ≠ p.scope ∨ p.rounds ≤ spent p.id rows) :
    reserve p r rows = none := by
  unfold reserve
  apply if_neg
  rintro ⟨ha, hp, hs, hr, _⟩
  rcases bad with h | h | h | h
  · simp [h] at ha
  · exact h hp
  · exact h hs
  · exact Nat.not_lt_of_ge h hr

-- Either ID remains unavailable under any later approval, even after more rows.
theorem replay (p later : Policy) (r retry : Pair) (rows after newer : List Pair)
    (ok : reserve p r rows = some after)
    (same : retry.movement = r.movement ∨ retry.physics = r.physics) :
    reserve later retry (newer ++ after) = none := by
  have inserted := (atomic p r rows after ok).2.2.2.1
  subst after
  unfold reserve
  apply if_neg
  rintro ⟨_, _, _, _, move, check⟩
  rcases same with h | h
  · exact move (by simp [h])
  · exact check (by simp [h])

theorem otherPolicy (p : Policy) (r : Pair) (rows after : List Pair) (id : Nat)
    (ok : reserve p r rows = some after) (different : p.id ≠ id) :
    spent id after = spent id rows := by
  obtain ⟨_, current, _, inserted, _⟩ := atomic p r rows after ok
  simp [inserted, spent, current, different]

#print axioms atomic
#print axioms stale
#print axioms replay
#print axioms otherPolicy
end AutonomousWorkshop
