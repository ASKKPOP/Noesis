namespace ReadPace
-- P-READPACE-01
def reserve (allowed : Bool) (now due : Nat) : Option Nat :=
  if allowed && decide (due ≤ now) then some (now + 25) else none

theorem permitted (allowed : Bool) (now due next : Nat) :
    reserve allowed now due = some next ↔
    allowed = true ∧ due ≤ now ∧ next = now + 25 := by
  cases allowed <;> by_cases h : due ≤ now <;> simp [reserve, h, eq_comm]

def backoff (now due : Nat) : Nat := max due (now + 120)

theorem providerBackoff (now due : Nat) : now + 120 ≤ backoff now due := by
  exact Nat.le_max_right _ _

#print axioms permitted
#print axioms providerBackoff
-- P-READPACE-02
theorem idleOnly (current busy : Bool) (now due future : Nat) :
    reserve (current && !busy) now due = some future ↔
    current = true ∧ busy = false ∧ due ≤ now ∧ future = now + 25 := by
  rw [permitted]
  simp [and_assoc]

#print axioms idleOnly
end ReadPace
