namespace ReportedTokens
-- P-PULSE-06 Nonnegative token counts in each direction.
theorem reportedTotal (total count limit : Nat) (h : total ≤ limit) :
    min limit (total + count) = total + min count (limit - total) := by
  omega
#print axioms reportedTotal
end ReportedTokens
