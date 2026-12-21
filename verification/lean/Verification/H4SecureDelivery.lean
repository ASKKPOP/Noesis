namespace H4SecureDelivery
-- P-H4QUEUE-01: current issuer and recipient binding with the independently enabled narrow channel.
def canClaim (enabled issuer recipient key queued : Bool) : Bool :=
    enabled && issuer && recipient && key && queued

theorem currentGrant (e i r k q : Bool) (h : canClaim e i r k q = true) :
    e = true ∧ i = true ∧ r = true ∧ k = true ∧ q = true := by
  simpa [canClaim, Bool.and_assoc] using h

-- P-H4QUEUE-02: exact command, claim ID, revision and the bounded authorizing interval.
def receiptBound (scope claim digest revision : Bool) (start deadline applied : Nat) : Bool :=
    scope && claim && digest && revision && decide (start ≤ applied ∧ applied ≤ deadline)

theorem withinAuthorizedWindow (s c d r : Bool) (start deadline applied : Nat)
    (h : receiptBound s c d r start deadline applied = true) :
    s = true ∧ c = true ∧ d = true ∧ r = true ∧ start ≤ applied ∧ applied ≤ deadline := by
  simpa [receiptBound, Bool.and_assoc] using h

-- P-H4QUEUE-03: the immutable reservation is consumed once; completion needs persisted exact correlation.
def reserve (already receipt : Bool) : Bool := already || receipt
theorem reserveIdempotent (a r : Bool) : reserve (reserve a r) r = reserve a r := by
  cases a <;> cases r <;> decide

def audited (reserved linked persisted : Bool) : Bool := reserved && linked && persisted
theorem persistedOnly (r l p : Bool) (h : audited r l p = true) :
    r = true ∧ l = true ∧ p = true := by
  simpa [audited, Bool.and_assoc] using h
end H4SecureDelivery
