namespace GoalObligationPay

structure Snapshot where
  configured : Bool
  current : Bool
  joined : Bool
  versioned : Bool
  own : Bool
  payable : Bool
  amount : Nat
  balance : Nat
  deriving DecidableEq

def dispatch (s : Snapshot) : Bool :=
  s.configured && s.current && s.joined && s.versioned && s.own && s.payable &&
  (s.amount > 0) && (s.amount ≤ s.balance)

-- P-GOALPAY-01
theorem dispatch_authorized (s : Snapshot) (h : dispatch s = true) :
    s.configured = true ∧ s.current = true ∧ s.joined = true ∧ s.versioned = true ∧
    s.own = true ∧ s.payable = true ∧ s.amount > 0 ∧ s.amount ≤ s.balance := by
  simpa [dispatch, and_assoc] using h

structure Grid where
  own : Bool
  counterpartyExact : Bool
  payable : Bool
  amount : Nat
  balance : Nat
  paid : Bool
  deriving DecidableEq

def cas (g : Grid) (expected : Nat) : Grid :=
  if g.own && g.counterpartyExact && g.payable && !g.paid &&
     (g.amount = expected) && (0 < g.amount) && (g.amount ≤ g.balance) then
    { g with paid := true, balance := g.balance - g.amount }
  else g

-- P-GOALPAY-02
theorem cas_once (g : Grid) (expected : Nat) :
    cas (cas g expected) expected = cas g expected := by
  unfold cas
  split <;> rename_i h
  · simp
  · simp [h]

theorem cas_exact (g : Grid) (expected : Nat) (h : (cas g expected).balance ≠ g.balance) :
    g.own = true ∧ g.counterpartyExact = true ∧ g.payable = true ∧ g.paid = false ∧
    g.amount = expected ∧ 0 < g.amount ∧ g.amount ≤ g.balance := by
  unfold cas at h
  split at h
  · rename_i yes
    simpa [and_assoc] using yes
  · simp at h

def acknowledge (success versionExact identityExact subjectExact amountExact : Bool) : Bool :=
  success && versionExact && identityExact && subjectExact && amountExact

theorem ack_exact (success versionExact identityExact subjectExact amountExact : Bool)
    (h : acknowledge success versionExact identityExact subjectExact amountExact = true) :
    success = true ∧ versionExact = true ∧ identityExact = true ∧ subjectExact = true ∧ amountExact = true := by
  simpa [acknowledge, and_assoc] using h

end GoalObligationPay
