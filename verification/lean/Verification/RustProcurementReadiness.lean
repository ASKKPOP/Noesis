namespace RustProcurementReadiness
-- P-RUSTPROC-01: authorization is an owner grant or exact preceding design/take receipt.
def authorized (owner first preceding current paused : Bool) : Bool :=
  owner && (first || preceding) && current && !paused

theorem dispatch_authority (owner first preceding current paused : Bool)
    (h : authorized owner first preceding current paused = true) :
    owner = true ∧ (first = true ∨ preceding = true) ∧ current = true ∧ paused = false := by
  simp [authorized, Bool.and_assoc] at h
  exact h

theorem derived_authority_requires_predecessor (owner preceding current paused : Bool)
    (h : authorized owner false preceding current paused = true) : preceding = true := by
  exact (dispatch_authority owner false preceding current paused h).2.1.resolve_left (by decide)

-- P-RUSTPROC-02: initial reservation admits ready work only; pending retry requires exact absence and fresh authority.
inductive JobState where | ready | pending | complete deriving DecidableEq

def reserve (state : JobState) (eligible : Bool) : Option JobState :=
  if state = .ready && eligible then some .pending else none

theorem pending_never_reserves_as_new (eligible : Bool) : reserve .pending eligible = none := by
  simp [reserve]

def retryAllowed (pending ambiguous receiptAbsent fresh current : Bool) : Bool :=
  pending && ambiguous && receiptAbsent && fresh && current

theorem retry_requires_fresh_receipt_absence (p a r f c : Bool)
    (h : retryAllowed p a r f c = true) : p = true ∧ a = true ∧ r = true ∧ f = true ∧ c = true := by
  simp [retryAllowed, Bool.and_assoc] at h
  exact h

-- P-RUSTPROC-03: all immutable fields must match the persisted approval.
structure Receipt where
  version : Bool
  identity : Bool
  key : Bool
  action : Bool
  target : Bool
  fingerprint : Bool
  amountOrRound : Bool

def exactReceipt (r : Receipt) : Bool :=
  r.version && r.identity && r.key && r.action && r.target && r.fingerprint && r.amountOrRound

theorem recovered_only_exact (r : Receipt) (h : exactReceipt r = true) :
    r.version = true ∧ r.identity = true ∧ r.key = true ∧ r.action = true ∧ r.target = true ∧ r.fingerprint = true ∧ r.amountOrRound = true := by
  simp [exactReceipt, Bool.and_assoc] at h
  exact h

#print axioms dispatch_authority
#print axioms derived_authority_requires_predecessor
#print axioms pending_never_reserves_as_new
#print axioms retry_requires_fresh_receipt_absence
#print axioms recovered_only_exact
end RustProcurementReadiness
