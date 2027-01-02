namespace SoakWindow

-- P-SOAK-23. Natural numbers count whole monotonic seconds.
def complete (elapsed worst : Nat) (healthy recall skill integrity : Bool) : Bool :=
  decide (elapsed ≥ 86400) && decide (0 < worst) && decide (worst ≤ 120) && healthy && recall && skill && integrity

theorem completeIff (elapsed worst : Nat) (healthy recall skill integrity : Bool) :
    complete elapsed worst healthy recall skill integrity = true ↔
    elapsed ≥ 86400 ∧ 0 < worst ∧ worst ≤ 120 ∧ healthy ∧ recall ∧ skill ∧ integrity := by
  simp [complete, and_assoc]

theorem gapPersists (elapsed worst next : Nat) (healthy recall skill integrity : Bool)
    (gap : worst > 120) :
    complete elapsed (max worst next) healthy recall skill integrity = false := by
  have h : ¬ max worst next ≤ 120 := by omega
  simp [complete, h]

#print axioms completeIff
#print axioms gapPersists
end SoakWindow
