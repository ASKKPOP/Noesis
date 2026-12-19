namespace GoalRevealNonce

def lowerHex (c : Char) : Bool := "0123456789abcdef".toList.contains c

def nonceValid (nonce : String) : Bool :=
  (nonce.length == 32) && nonce.toList.all lowerHex

def reservationAllowed (nonce : String) (observedReveal exactSaved : Bool) : Bool :=
  nonceValid nonce && observedReveal && exactSaved

-- P-GOALNONCE-01
theorem exact_nonce_format (nonce : String) (observedReveal exactSaved : Bool)
    (allowed : reservationAllowed nonce observedReveal exactSaved = true) :
    nonce.length = 32 ∧ (nonce.toList.all lowerHex = true) ∧
    observedReveal = true ∧ exactSaved = true := by
  simp [reservationAllowed, nonceValid] at allowed
  rcases allowed with ⟨⟨⟨length, charset⟩, phase⟩, saved⟩
  exact ⟨length, by simpa using charset, phase, saved⟩

theorem malformed_nonce_refused (nonce : String) (observedReveal exactSaved : Bool)
    (invalid : nonceValid nonce = false) : reservationAllowed nonce observedReveal exactSaved = false := by
  simp [reservationAllowed, invalid]

#print axioms exact_nonce_format
#print axioms malformed_nonce_refused
end GoalRevealNonce
