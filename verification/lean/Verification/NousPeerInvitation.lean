namespace NousPeerInvitation

inductive State where
  | draft | dispatched | linked
  deriving DecidableEq

def claim : State → Option State
  | .draft => some .dispatched
  | .dispatched | .linked => none

-- P-NAUTO-05
theorem claimed_invitation_cannot_be_claimed_again
    (initial next : State) (h : claim initial = some next) :
    claim next = none := by
  cases initial <;> simp [claim] at h
  rw [← h]
  rfl

def select (peer owner : Nat) (awake active isNous credentialMatches : Bool) : Option Nat :=
  if peer != owner && awake && active && isNous && credentialMatches then some peer else none

-- P-NAUTO-06
theorem selected_peer_is_an_awake_distinct_credentialed_nous
    (peer owner : Nat) (awake active isNous credentialMatches : Bool) (selected : Nat)
    (h : select peer owner awake active isNous credentialMatches = some selected) :
    selected ≠ owner ∧ awake = true ∧ active = true ∧ isNous = true ∧ credentialMatches = true := by
  simp only [select, Bool.and_eq_true] at h
  split at h
  · rename_i allowed
    simp only [bne_iff_ne] at allowed
    obtain ⟨⟨⟨⟨distinct, here⟩, live⟩, nous⟩, credential⟩ := allowed
    have same : peer = selected := Option.some.inj h
    exact ⟨same ▸ distinct, here, live, nous, credential⟩
  · contradiction

#print axioms claimed_invitation_cannot_be_claimed_again
#print axioms selected_peer_is_an_awake_distinct_credentialed_nous
end NousPeerInvitation
