namespace ContinuousTurn

def start (last tick : Nat) (busy allowed : Bool) : Bool :=
  allowed && !busy && decide (tick > last)

-- P-CONTTURN-01
theorem single_turn (last tick : Nat) (busy allowed : Bool) :
    start last tick busy allowed = true ↔
      allowed = true ∧ busy = false ∧ last < tick := by
  simp [start, and_assoc]

def save (current different : Bool) (size count : Nat) :=
  if current && different && decide (0 < size ∧ size ≤ 1200) then count + 1 else count

-- P-CONTTURN-02
theorem note_progress (current different : Bool) (size count : Nat) :
    save current different size count = count + 1 ↔
      current = true ∧ different = true ∧ 0 < size ∧ size ≤ 1200 := by
  simp [save, and_assoc]

end ContinuousTurn
