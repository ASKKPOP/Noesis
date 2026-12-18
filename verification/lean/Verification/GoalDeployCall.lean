namespace GoalDeployCall

inductive Outcome where
  | refused | unacknowledged | recorded
  deriving DecidableEq

structure Waits where
  untilTick : Nat
  followUp : Bool
  deriving DecidableEq

def updateWaits (old : Waits) (cycleEpoch nowEpoch tick retry : Nat) (outcome : Outcome) : Waits :=
  if cycleEpoch = nowEpoch then
    if outcome = .recorded then ⟨0, true⟩ else ⟨tick + retry, old.followUp⟩
  else old

def counted (outcome : Outcome) : Bool := outcome != .refused

def remember (outcome : Outcome) : Bool := outcome == .recorded

def due (waits : Waits) (tick : Nat) : Bool := waits.untilTick <= tick

def schedulerCandidate (configured assigned deploy validVersion : Bool) : Bool :=
  configured && assigned && deploy && validVersion

-- P-GOALDEPLOYCALL-01
theorem only_configured_deploy (configured assigned deploy validVersion : Bool)
    (h : schedulerCandidate configured assigned deploy validVersion = true) :
    configured = true ∧ assigned = true ∧ deploy = true ∧ validVersion = true := by
  simpa [schedulerCandidate, and_assoc] using h

-- Only an exact receipt earns a success memory. Unacknowledged dispatches still
-- count against the write budget because they could have committed.
theorem record_only (o : Outcome) (h : remember o = true) : o = .recorded := by
  simpa [remember] using h

theorem uncertain_counts_without_success : counted .unacknowledged = true ∧ remember .unacknowledged = false := by
  decide

-- P-GOALDEPLOYCALL-02
-- Old-clock outcomes do not replace the current wait. A same-clock uncertain
-- outcome cannot be scheduled before its computed retry time.
theorem old_epoch_preserves_wait (old : Waits) (cycleEpoch nowEpoch tick retry : Nat)
    (o : Outcome) (h : cycleEpoch ≠ nowEpoch) :
    updateWaits old cycleEpoch nowEpoch tick retry o = old := by
  simp [updateWaits, h]

theorem uncertain_waits (old : Waits) (epoch tick retry candidateTick : Nat)
    (h : candidateTick < tick + retry) :
    due (updateWaits old epoch epoch tick retry .unacknowledged) candidateTick = false := by
  simp [due, updateWaits]
  exact h

#print axioms only_configured_deploy
#print axioms record_only
#print axioms uncertain_counts_without_success
#print axioms old_epoch_preserves_wait
#print axioms uncertain_waits
end GoalDeployCall
