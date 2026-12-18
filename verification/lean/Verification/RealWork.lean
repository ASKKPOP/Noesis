namespace RealWork
-- P-WORKREAL-01
def advance (builder approved matching current saved : Bool) (done : Nat) : Nat :=
  if builder && approved && matching && current && saved then done + 1 else done

theorem exactAdvance (b a m c s : Bool) (n : Nat) :
    advance b a m c s n = n + 1 ↔
      b = true ∧ a = true ∧ m = true ∧ c = true ∧ s = true := by
  simp [advance, and_assoc]

#print axioms exactAdvance
end RealWork
