namespace HardPhysics

-- P-HARDPHYS-01. Nonnegative quantities in a common fixed unit.
def challenge (consumption generation dissipated radiated : Nat) : Bool :=
  decide (generation > 0 ∧ radiated > 0 ∧
    consumption * 10 ≥ generation * 9 ∧ dissipated * 10 ≥ radiated * 9)

def enough (load capacity : Nat) : Prop :=
  capacity ≠ 0 ∧ load ≥ (9 * capacity + 9) / 10

theorem jointDemand (c g d r : Nat) :
    challenge c g d r = true ↔ enough c g ∧ enough d r := by
  simp only [challenge, decide_eq_true_eq, enough]
  omega

theorem overloadReachesGrid (c g d r : Nat) (hg : 0 < g)
    (power : c > g) (thermal : enough d r) : challenge c g d r = true := by
  rw [jointDemand]
  exact ⟨by unfold enough; omega, thermal⟩

#print axioms jointDemand
#print axioms overloadReachesGrid
end HardPhysics
