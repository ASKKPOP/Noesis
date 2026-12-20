import Std

namespace GoalTypeBBondEligibility

inductive Evidence where
  | met | unmet | unverified
  deriving DecidableEq

inductive Caller where
  | sponsor | government | other | visitor | anon
  deriving DecidableEq

def eligible (evidence : Evidence) (mature : Bool) (caller : Caller) : Prop :=
  evidence = .met ∧ mature = true ∧ (caller = .sponsor ∨ caller = .government)

-- P-GOALBOND-01: a legacy request flag cannot substitute for authoritative evidence.
theorem evidence_required (e : Evidence) (mature : Bool) (c : Caller)
    (h : eligible e mature c) : e = .met ∧ mature = true := by
  exact ⟨h.1, h.2.1⟩

theorem authorized_caller (e : Evidence) (mature : Bool) (c : Caller)
    (h : eligible e mature c) : c = .sponsor ∨ c = .government := by
  exact h.2.2

structure Ledger where
  held : Nat
  treasury : Nat
  sponsor : Nat
  receipts : Nat
  deriving DecidableEq

def refund (s : Ledger) : Ledger :=
  if 0 < s.held ∧ s.held ≤ s.treasury then
    ⟨0, s.treasury - s.held, s.sponsor + s.held, s.receipts + 1⟩
  else s

-- P-GOALBOND-02: successful settlement is conservative and admits no replay.
theorem refund_conserves (s : Ledger) : (refund s).treasury + (refund s).sponsor =
    s.treasury + s.sponsor := by
  unfold refund
  split
  · rename_i h
    simp
    omega
  · rfl

theorem refund_idempotent (s : Ledger) : refund (refund s) = refund s := by
  unfold refund
  split
  · simp
  · simp

theorem shortfall_preserves (s : Ledger) (h : s.treasury < s.held) : refund s = s := by
  unfold refund
  split
  · rename_i valid
    omega
  · rfl

end GoalTypeBBondEligibility
