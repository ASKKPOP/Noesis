namespace IouPaymentReceipt

structure Debt where
  amount : Nat
  settled : Bool
  paid : Option Nat
  deriving DecidableEq

def readReceipt (own : Bool) (debt : Debt) : Option Nat :=
  if own then debt.paid else none

def pay (debt : Debt) (funds : Nat) : Option Debt :=
  if debt.settled || debt.paid.isSome || debt.amount = 0 || debt.amount > funds then none
  else some {debt with settled := true, paid := some debt.amount}

def mirror (debt : Debt) (amount : Nat) (settled : Bool) : Debt :=
  if debt.paid.isSome then debt else {debt with amount := amount, settled := settled}

-- P-IOURECEIPT-01
theorem foreign_refused (d : Debt) : readReceipt false d = none := by rfl

theorem legacy_or_net_unknown (own : Bool) (d : Debt) (h : d.paid = none) :
    readReceipt own d = none := by cases own <;> simp [readReceipt, h]

theorem direct_payment_exact (d : Debt) (funds : Nat) (p : Debt) (h : pay d funds = some p) :
    p.paid = some d.amount ∧ p.settled = true := by
  unfold pay at h
  split at h
  · contradiction
  · injection h with h
    subst p
    simp

-- P-IOURECEIPT-02
theorem stale_mirror_preserves (d : Debt) (paid amount : Nat) (settled : Bool) (h : d.paid = some paid) :
    mirror d amount settled = d := by simp [mirror, h]

theorem paid_retry_refused (d : Debt) (amount funds : Nat) (h : d.paid = some amount) :
    pay d funds = none := by simp [pay, h]

end IouPaymentReceipt
#print axioms IouPaymentReceipt.foreign_refused
#print axioms IouPaymentReceipt.legacy_or_net_unknown
#print axioms IouPaymentReceipt.direct_payment_exact
#print axioms IouPaymentReceipt.stale_mirror_preserves
#print axioms IouPaymentReceipt.paid_retry_refused
