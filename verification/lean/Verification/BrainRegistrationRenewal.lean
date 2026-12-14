namespace BrainRegistrationRenewal

def eligible (live owner key : Bool) (now bearerEnd expires window : Nat) : Bool :=
  live && owner && key && decide (now < bearerEnd ∧ now < expires ∧ expires ≤ now + window)

def renew (live owner key : Bool) (now bearerEnd expires window term : Nat) : Nat :=
  if eligible live owner key now bearerEnd expires window then now + term else expires

-- P-BREN-01 An updated expiry requires the same live holder and a fresh proof.
theorem onlyCurrent (live owner key : Bool) (now bearerEnd expires window term : Nat) :
    renew live owner key now bearerEnd expires window term ≠ expires →
      live = true ∧ owner = true ∧ key = true ∧ now < bearerEnd ∧ now < expires ∧ expires ≤ now+window := by
  unfold renew
  split
  · rename_i h
    simp only [eligible, Bool.and_eq_true, decide_eq_true_eq] at h
    exact fun _ => ⟨h.1.1.1, h.1.1.2, h.1.2, h.2.1, h.2.2.1, h.2.2.2⟩
  · simp

-- P-BREN-02 A fresh eligible heartbeat installs precisely a new term and makes immediate retries no-ops.
theorem termAndRetry (live owner key : Bool) (now bearerEnd expires window term : Nat)
    (proof : eligible live owner key now bearerEnd expires window = true) (longer : window < term) :
    renew live owner key now bearerEnd expires window term = now + term ∧
      renew live owner key now bearerEnd (now+term) window term = now+term := by
  have closed : ¬ (now + term ≤ now + window) := by omega
  constructor
  · simp [renew, proof]
  · simp [renew, eligible, closed]

-- P-BREN-02 Clamp an invalid last-day ordinal, preserving every valid day.
theorem clampedDay (day daysInTarget : Nat) :
    min day daysInTarget ≤ daysInTarget ∧ (day ≤ daysInTarget → min day daysInTarget = day) :=
  ⟨Nat.min_le_right .., Nat.min_eq_left⟩

end BrainRegistrationRenewal

#print axioms BrainRegistrationRenewal.onlyCurrent
#print axioms BrainRegistrationRenewal.termAndRetry
#print axioms BrainRegistrationRenewal.clampedDay
