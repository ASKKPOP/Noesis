namespace NousRoomPilot

inductive State where
  | offered | accepted | declined | withdrawn | verified
deriving DecidableEq

inductive Actor where
  | proposer | peer | outsider
deriving DecidableEq

def accept (state : State) (actor : Actor) (shared current fresh : Bool) : Bool :=
  decide (state = .offered ∧ actor = .peer) && shared && current && fresh

def verify (state : State) (actor : Actor) (shared current fresh : Bool) : Bool :=
  decide (state = .accepted ∧ actor = .proposer) && shared && current && fresh

-- P-ROOMSOCIAL-03, P-ROOMSOCIAL-06
theorem bindsConsent (state : State) (actor : Actor) (shared current fresh : Bool) :
    accept state actor shared current fresh = true ↔
    state = .offered ∧ actor = .peer ∧ shared = true ∧ current = true ∧ fresh = true := by
  simp [accept, Bool.and_eq_true, and_assoc]

-- P-ROOMSOCIAL-03
theorem verifyAfterAcceptance (state : State) (actor : Actor) (shared current fresh : Bool)
    (h : verify state actor shared current fresh = true) : state = .accepted := by
  simp [verify, Bool.and_eq_true, and_assoc] at h
  exact h.1

-- P-ROOMSOCIAL-04
def visible (joined sharing : Bool) (now expiry : Nat) : Bool :=
  joined && sharing && decide (now < expiry)

theorem onlyLiveShares (joined sharing : Bool) (now expiry : Nat) :
    visible joined sharing now expiry = true ↔
    joined = true ∧ sharing = true ∧ now < expiry := by
  simp [visible, Bool.and_eq_true, and_assoc]

-- P-ROOMSOCIAL-05, P-ROOMSOCIAL-08
def canEnter (enabled known : Bool) : Bool := enabled && !known

theorem replayDoesNotReenter (enabled : Bool) : canEnter enabled true = false := by
  simp [canEnter]

theorem pauseStopsEntry (known : Bool) : canEnter false known = false := by
  simp [canEnter]

#print axioms bindsConsent
#print axioms verifyAfterAcceptance
#print axioms onlyLiveShares
#print axioms replayDoesNotReenter
#print axioms pauseStopsEntry
end NousRoomPilot
