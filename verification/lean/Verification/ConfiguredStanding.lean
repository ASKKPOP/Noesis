namespace ConfiguredStanding
-- P-CASSTANDING-01: the current passport's same-Grid exile is the controlling fact.
def mayApply (observed here _elsewhere : Bool) : Bool := observed && !here

theorem currentStanding (observed here elsewhere : Bool) (h : mayApply observed here elsewhere = true) : here = false := by
  simp [mayApply] at h
  exact h.2

theorem otherGridIndependent (observed here : Bool) : mayApply observed here false = mayApply observed here true := by rfl

#print axioms currentStanding
#print axioms otherGridIndependent
end ConfiguredStanding
