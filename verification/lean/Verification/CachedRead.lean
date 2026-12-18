namespace CachedRead
-- P-CACHEDREAD-01
def screen (allowed waiting reviewed : Bool) (now next : Nat) : Bool :=
  allowed && waiting && !reviewed && decide (next ≤ now)

theorem eligible (allowed waiting reviewed : Bool) (now next : Nat) :
    screen allowed waiting reviewed now next = true ↔
      allowed = true ∧ waiting = true ∧ reviewed = false ∧ next ≤ now := by
  simp [screen, and_assoc]

theorem once (allowed waiting : Bool) (now next : Nat) :
    screen allowed waiting true now next = false := by
  simp [screen]

#print axioms eligible
#print axioms once
end CachedRead
