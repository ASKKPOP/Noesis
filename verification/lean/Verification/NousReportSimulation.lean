namespace Verification.NousReportSimulation

structure Card where
  grid : Nat
  id : Nat
  version : Nat
  deriving DecidableEq

def acceptReceipt (card receipt : Card) : Bool :=
  decide (receipt.grid = card.grid ∧ receipt.id = card.id ∧ receipt.version = card.version + 1)

def applyReceipt (card receipt : Card) : Card :=
  if acceptReceipt card receipt then { card with version := receipt.version } else card

-- P-REPORTSIM-01
theorem progressRequiresExactReceipt (card receipt : Card) (changed : applyReceipt card receipt ≠ card) :
    receipt.grid = card.grid ∧ receipt.id = card.id ∧ receipt.version = card.version + 1 := by
  by_cases exactReceipt : receipt.grid = card.grid ∧ receipt.id = card.id ∧ receipt.version = card.version + 1
  · exact exactReceipt
  · exact False.elim (changed (by simp [applyReceipt, acceptReceipt, exactReceipt]))

-- P-REPORTSIM-02
theorem refusalLeavesCardUnchanged (card receipt : Card)
    (invalid : ¬ (receipt.grid = card.grid ∧ receipt.id = card.id ∧ receipt.version = card.version + 1)) :
    applyReceipt card receipt = card := by
  simp [applyReceipt, acceptReceipt, invalid]

theorem acceptanceAdvancesOne (card receipt : Card)
    (exactReceipt : receipt.grid = card.grid ∧ receipt.id = card.id ∧ receipt.version = card.version + 1) :
    applyReceipt card receipt = { card with version := card.version + 1 } := by
  simp [applyReceipt, acceptReceipt, exactReceipt, exactReceipt.2.2]

theorem replayLeavesCardUnchanged (card receipt : Card) :
    applyReceipt (applyReceipt card receipt) receipt = applyReceipt card receipt := by
  by_cases exactReceipt : receipt.grid = card.grid ∧ receipt.id = card.id ∧ receipt.version = card.version + 1
  · rw [acceptanceAdvancesOne card receipt exactReceipt]
    apply refusalLeavesCardUnchanged
    intro replay
    have impossible : card.version + 1 = card.version + 1 + 1 := exactReceipt.2.2.symm.trans replay.2.2
    exact (Nat.ne_of_lt (Nat.lt_succ_self (card.version + 1))) impossible
  · simp [refusalLeavesCardUnchanged card receipt exactReceipt]

#print axioms progressRequiresExactReceipt
#print axioms refusalLeavesCardUnchanged
#print axioms acceptanceAdvancesOne
#print axioms replayLeavesCardUnchanged

end Verification.NousReportSimulation
