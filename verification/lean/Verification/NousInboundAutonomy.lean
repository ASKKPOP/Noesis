namespace Verification.NousInboundAutonomy

structure Policy where
  automatic : Bool
  paused : Bool
  revision : Nat

inductive Action where
  | list | model | claim | reply | lore
  deriving DecidableEq

def allowed (policy : Policy) (captured : Nat) : Bool :=
  policy.automatic && !policy.paused && decide (captured = policy.revision)

def dispatch (policy : Policy) (captured : Nat) (action : Action) : Option Action :=
  if allowed policy captured then some action else none

def recordAcceptedClaim (matched : Bool) : Bool := matched

-- P-NAUTO-11
theorem currentAutomaticPolicyAllowsInbound (policy : Policy) (action : Action)
    (automatic : policy.automatic = true) (running : policy.paused = false) :
    dispatch policy policy.revision action = some action := by
  simp [dispatch, allowed, automatic, running]

theorem pausedPolicyBlocksInbound (policy : Policy) (captured : Nat) (action : Action)
    (paused : policy.paused = true) : dispatch policy captured action = none := by
  simp [dispatch, allowed, paused]

theorem stalePolicyBlocksInbound (policy : Policy) (captured : Nat) (action : Action)
    (stale : captured ≠ policy.revision) : dispatch policy captured action = none := by
  simp [dispatch, allowed, stale]

theorem nonAutomaticPolicyBlocksInbound (policy : Policy) (captured : Nat) (action : Action)
    (other : policy.automatic = false) : dispatch policy captured action = none := by
  simp [dispatch, allowed, other]

theorem matchingClaimRecordedAfterPolicyChange (policy : Policy) (captured : Nat) :
    recordAcceptedClaim true = true ∧
      (captured ≠ policy.revision → dispatch policy captured .lore = none) := by
  exact ⟨rfl, stalePolicyBlocksInbound policy captured .lore⟩

#print axioms currentAutomaticPolicyAllowsInbound
#print axioms pausedPolicyBlocksInbound
#print axioms stalePolicyBlocksInbound
#print axioms nonAutomaticPolicyBlocksInbound
#print axioms matchingClaimRecordedAfterPolicyChange

end Verification.NousInboundAutonomy
