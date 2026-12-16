namespace NousRoomSocialSettings

/-- P-ROOMSOCIAL-09. Dispatch uses current local settings and the live room. -/
def eligible (enabled running current ownShared peerShared : Bool) : Bool :=
  enabled && running && current && ownShared && peerShared

inductive Phase
  | none | offered | friends | closed
  deriving DecidableEq, BEq

def canOffer (authorized : Bool) (phase : Phase) : Bool :=
  authorized && phase == .none

def canAccept (authorized addressed exactVersion : Bool) (phase : Phase) : Bool :=
  authorized && addressed && exactVersion && phase == .offered

theorem authorization_requires_current_settings
    (enabled running current ownShared peerShared : Bool) :
    eligible enabled running current ownShared peerShared = true ↔
      enabled = true ∧ running = true ∧ current = true ∧
        ownShared = true ∧ peerShared = true := by
  cases enabled <;> cases running <;> cases current <;> cases ownShared <;>
    cases peerShared <;> decide

theorem acceptance_requires_exact_current_invitation
    (authorized addressed exactVersion : Bool) (phase : Phase) :
    canAccept authorized addressed exactVersion phase = true ↔
      authorized = true ∧ addressed = true ∧ exactVersion = true ∧ phase = .offered := by
  cases authorized <;> cases addressed <;> cases exactVersion <;> cases phase <;> decide

theorem terminal_cannot_reoffer (authorized : Bool) :
    canOffer authorized .closed = false := by
  cases authorized <;> decide

#print axioms authorization_requires_current_settings
#print axioms acceptance_requires_exact_current_invitation
#print axioms terminal_cannot_reoffer

end NousRoomSocialSettings
