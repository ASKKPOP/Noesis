namespace RustDutyIouReceipt
-- P-RUSTDUTY-04: absence of an IOU is never a matching immutable receipt.
structure Receipt where
  version : Bool
  debtor : Bool
  id : Bool
  creditor : Bool
  amount : Bool
  paid : Bool
  tick : Bool
  complete : Bool

def valid (r : Receipt) : Bool := r.version && r.debtor && r.id && r.creditor && r.amount && r.paid && r.tick && r.complete

def reconciled (persisted : Bool) (receipt : Option Receipt) : Bool :=
  persisted && match receipt with | none => false | some r => valid r

theorem no_absence_recovery (persisted : Bool) : reconciled persisted none = false := by simp [reconciled]
theorem independent_receipt_exact (persisted : Bool) (r : Receipt) (recovered : reconciled persisted (some r) = true) :
    persisted = true ∧ r.version = true ∧ r.debtor = true ∧ r.id = true ∧ r.creditor = true ∧ r.amount = true ∧ r.paid = true ∧ r.tick = true ∧ r.complete = true := by
  simp [reconciled,valid,Bool.and_assoc] at recovered
  exact recovered

#print axioms no_absence_recovery
#print axioms independent_receipt_exact
end RustDutyIouReceipt
