namespace Verification.NousContinuitySandbox

def recordEffect (count : Nat) : Nat :=
  if count = 0 then 1 else count

-- P-CONTINUITYSIM-01
theorem stableEffectAtMostOnce (count : Nat) (bounded : count ≤ 1) : recordEffect count = 1 := by
  by_cases empty : count = 0
  · simp [recordEffect, empty]
  · have positive : 0 < count := Nat.pos_of_ne_zero empty
    have one : count = 1 := Nat.le_antisymm bounded (Nat.succ_le_of_lt positive)
    simp [recordEffect, one]

theorem stableEffectReplay (count : Nat) : recordEffect (recordEffect count) = recordEffect count := by
  by_cases empty : count = 0 <;> simp [recordEffect, empty]

def chooseOld (age : Nat) (competing : Bool) : Bool :=
  decide (age ≥ 4) || !competing

inductive Receipt where
  | recorded | absent | unavailable
  deriving DecidableEq

inductive Decision where
  | idle | close | retry | wait
  deriving DecidableEq

def checkLease (eligible : Bool) (started tick : Nat) (receipt : Receipt) : Decision :=
  if eligible && decide (tick ≥ started + 2) then
    match receipt with
    | .recorded => .close
    | .absent => .retry
    | .unavailable => .wait
  else .idle

-- P-CONTINUITYSIM-02
theorem agedPendingWins (age : Nat) (competing : Bool) (due : age ≥ 4) :
    chooseOld age competing = true := by
  simp [chooseOld, due]

theorem expiredClaimIsReexamined (started tick : Nat) (expired : tick ≥ started + 2) :
    checkLease true started tick .recorded = .close ∧
    checkLease true started tick .absent = .retry ∧
    checkLease true started tick .unavailable = .wait := by
  simp [checkLease, expired]

theorem ineligibleClaimDoesNotRun (started tick : Nat) (receipt : Receipt) :
    checkLease false started tick receipt = .idle := by
  simp [checkLease]

#print axioms stableEffectAtMostOnce
#print axioms stableEffectReplay
#print axioms agedPendingWins
#print axioms expiredClaimIsReexamined
#print axioms ineligibleClaimDoesNotRun

end Verification.NousContinuitySandbox
