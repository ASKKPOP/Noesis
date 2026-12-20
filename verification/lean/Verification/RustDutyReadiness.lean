namespace RustDutyReadiness

-- P-RUSTDUTY-01
-- Some revision requires configured Automatic, current revision and joined link.
def revealAllowed (joined configured : Bool) (current expected : Option Nat) : Bool :=
  joined && match expected with
  | some revision => configured && current == some revision
  | none => !configured

theorem configured_exact_revision (joined configured : Bool) (current : Option Nat) (revision : Nat)
    (allowed : revealAllowed joined configured current (some revision) = true) :
    joined = true ∧ configured = true ∧ current = some revision := by
  simp [revealAllowed] at allowed
  exact allowed

inductive Operation where | dues | iou | ballotCommit | ballotReveal deriving DecidableEq
inductive State where | unavailable | uncertain | expired | recovered | paused | unfunded deriving DecidableEq
structure Alert where
  operation : Operation
  state : State
  deadline : Option Nat
  observed : Nat

-- P-RUSTDUTY-02: an owner-private identifier is never part of the UI projection.
def project (operation : Operation) (state : State) (deadline : Option Nat) (observed : Nat) (_subject : String) : Alert :=
  ⟨operation,state,deadline,observed⟩

theorem private_projection (operation : Operation) (state : State) (deadline : Option Nat)
    (observed : Nat) (a b : String) : project operation state deadline observed a = project operation state deadline observed b := rfl

-- P-RUSTDUTY-03: a failed or uncertain receipt cannot record recovery.
def receipt (ack current : Bool) : State :=
  if ack then .recovered else if current then .uncertain else .paused

theorem recovered_needs_ack (ack current : Bool) (recovered : receipt ack current = .recovered) : ack = true := by
  cases ack <;> cases current <;> simp [receipt] at recovered <;> rfl

#print axioms configured_exact_revision
#print axioms private_projection
#print axioms recovered_needs_ack
end RustDutyReadiness
