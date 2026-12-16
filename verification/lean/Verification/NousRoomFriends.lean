namespace NousRoomFriends

def accept (offered addressed current fresh sameVisit : Bool) : Bool :=
  offered && addressed && current && fresh && sameVisit

-- P-ROOMSOCIAL-01
theorem exactConsent (offered addressed current fresh sameVisit : Bool) :
    accept offered addressed current fresh sameVisit = true ↔
    offered = true ∧ addressed = true ∧ current = true ∧ fresh = true ∧ sameVisit = true := by
  simp [accept, Bool.and_eq_true, and_assoc]

def card (accepted participant removed : Bool) (peer : Nat) : Option Nat :=
  if accepted && participant && !removed then some peer else none

-- P-ROOMSOCIAL-02
theorem contactOnlyWhenMutual (accepted participant removed : Bool) (peer : Nat) :
    card accepted participant removed peer = some peer ↔
    accepted = true ∧ participant = true ∧ removed = false := by
  cases accepted <;> cases participant <;> cases removed <;> simp [card]

#print axioms exactConsent
#print axioms contactOnlyWhenMutual
end NousRoomFriends
