namespace PropertyReplay

/-- Remaining scheduler turns before the property cycle is idle. -/
def replyAllowed (remaining : Nat) : Bool := remaining == 0

/-- P-PROPERTY-07. No finite sequence of polls releases an in-flight reply. -/
theorem release_iff_finished (work polls : Nat) :
    replyAllowed (work - polls) = true ↔ work ≤ polls := by
  simp [replyAllowed, Nat.sub_eq_zero_iff_le]

#print axioms release_iff_finished
end PropertyReplay
