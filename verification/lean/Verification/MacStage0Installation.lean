namespace MacStage0Installation
-- P-MACSTAGE0-01: only confirmed absence and an absent marker allow first creation.
def first (markerExists markerMissing fileExists confirmedAbsent : Bool) : Bool :=
  !markerExists && markerMissing && !fileExists && confirmedAbsent

theorem noReset (missing fileExists absent : Bool) : first true missing fileExists absent = false := by simp [first]
theorem confirmedAbsence (a b c d : Bool) (h : first a b c d = true) : a=false ∧ b=true ∧ c=false ∧ d=true := by
  simp [first,Bool.and_assoc] at h
  exact h
#print axioms noReset
#print axioms confirmedAbsence
end MacStage0Installation
