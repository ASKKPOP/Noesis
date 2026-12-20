namespace PolisCosponsor

-- P-POLISCOS-01: independent support and present eligibility only.
def authorized (informed support role openBill current : Bool) : Bool :=
  informed && support && role && openBill && current

theorem dispatch_requires_independent_support (i s r o c : Bool)
    (h : authorized i s r o c = true) :
    i = true ∧ s = true ∧ r = true ∧ o = true ∧ c = true := by
  simp [authorized, Bool.and_assoc] at h
  exact h

-- P-POLISCOS-02: exact receipt binds each immutable dimension.
def receipt (version caller key action bill hash count : Bool) : Bool :=
  version && caller && key && action && bill && hash && count

theorem recovered_requires_exact_receipt (v c k a b h n : Bool)
    (proof : receipt v c k a b h n = true) :
    v = true ∧ c = true ∧ k = true ∧ a = true ∧ b = true ∧ h = true ∧ n = true := by
  simp [receipt, Bool.and_assoc] at proof
  exact proof

-- P-POLISCOS-03: held states can reconcile only; retry requires absence and fresh authority.
inductive Phase where | ready | pending | held | complete | expired | declined | abstained
  deriving DecidableEq

def transition (old next : Phase) : Bool :=
  match old,next with
  | .ready, .pending | .ready, .expired | .pending, .pending | .pending, .held
  | .pending, .complete | .held, .complete => true
  | _,_ => false

theorem held_only_reconciles (p : Phase) (h : transition .held p = true) : p = .complete := by
  cases p <;> simp [transition] at h ⊢

theorem terminal_stays_terminal (p : Phase) : transition .complete p = false := by
  cases p <;> rfl

def retry (pending absence fresh current : Bool) : Bool :=
  pending && absence && fresh && current

theorem retry_requires_absence (p a f c : Bool) (h : retry p a f c = true) :
    p = true ∧ a = true ∧ f = true ∧ c = true := by
  simp [retry, Bool.and_assoc] at h
  exact h

#print axioms dispatch_requires_independent_support
#print axioms recovered_requires_exact_receipt
#print axioms held_only_reconciles
#print axioms terminal_stays_terminal
#print axioms retry_requires_absence
end PolisCosponsor
