/-
  P-LABORESCROW-01..04 — LaborEscrowStore (`grid/src/economy/labor-escrow-store.ts`)
  and treasury-funded labor_escrow rows (`grid/src/economy/procurement-store.ts`).

  Models the single-escrow state machine with:
    - normal payer account balance (`payerAcctBal : Nat`)
    - worker account balance (`workerAcctBal : Nat`)
    - civic treasury balance (`treasuryBal : Nat`)
    - phantom treasury account in nous_accounts (`strandedTreasuryAcct : Nat`)
    - escrow status (`none | funded | released | reclaimed`), payer kind (`normal | treasury`),
      amount (`Nat`), and fee (`Nat`, with `fee ≤ amount`).

  Proves:
    P-LABORESCROW-01: Reclaiming a funded treasury-payer escrow (amount > 0) credits
                      civic_treasury, never nous_accounts (strandedTreasuryAcct unchanged).
    P-LABORESCROW-02: Reclaiming a funded normal-payer escrow (amount > 0) credits the
                      payer's nous_accounts row, never civic_treasury; reclaiming a 0-wei
                      escrow transitions funded -> reclaimed with no credit op.
    P-LABORESCROW-03: Total wei (payerAcctBal + workerAcctBal + treasuryBal +
                      strandedTreasuryAcct + heldWei) is conserved across fund,
                      fundTreasury, release, and reclaim.
    P-LABORESCROW-04: Release and reclaim on any non-funded status are rejected, and
                      once released or reclaimed an escrow cannot be settled again.
-/
namespace LaborEscrow

inductive PayerKind where
  | normal
  | treasury
  deriving DecidableEq, Repr

inductive Status where
  | none
  | funded
  | released
  | reclaimed
  deriving DecidableEq, Repr

inductive CreditTarget where
  | none
  | account (amount : Nat)
  | treasury (amount : Nat)
  deriving DecidableEq, Repr

structure State where
  payerAcctBal : Nat
  workerAcctBal : Nat
  treasuryBal : Nat
  strandedTreasuryAcct : Nat
  status : Status
  payer : PayerKind
  amount : Nat
  fee : Nat
  deriving DecidableEq, Repr

def heldWei (s : State) : Nat :=
  match s.status with
  | .funded => s.amount
  | _ => 0

def totalWei (s : State) : Nat :=
  s.payerAcctBal + s.workerAcctBal + s.treasuryBal + s.strandedTreasuryAcct + heldWei s

/-- Exact routing decision of `LaborEscrowStore.reclaim()`. -/
def reclaimCredit (payer : PayerKind) (amount : Nat) : CreditTarget :=
  if amount = 0 then .none
  else
    match payer with
    | .treasury => .treasury amount
    | .normal => .account amount

/-- Model of `LaborEscrowStore.fund()` (normal payer). -/
def fundNous (s : State) (amt fee : Nat) : Option State :=
  if s.status ≠ .none then Option.none
  else if amt = 0 then Option.none
  else if fee > amt then Option.none
  else if s.payerAcctBal < amt then Option.none
  else
    some { s with
      payerAcctBal := s.payerAcctBal - amt
      status := .funded
      payer := .normal
      amount := amt
      fee := fee
    }

/-- Model of `ProcurementStore.award` / `takeAtBudget` treasury-funded escrow creation (allows 0 wei). -/
def fundTreasury (s : State) (amt : Nat) : Option State :=
  if s.status ≠ .none then Option.none
  else if s.treasuryBal < amt then Option.none
  else
    some { s with
      treasuryBal := s.treasuryBal - amt
      status := .funded
      payer := .treasury
      amount := amt
      fee := 0
    }

/-- Model of `LaborEscrowStore.release()`. -/
def release (s : State) : Option State :=
  if s.status ≠ .funded then Option.none
  else if s.fee > s.amount then Option.none
  else
    let toWorker := s.amount - s.fee
    some { s with
      workerAcctBal := s.workerAcctBal + toWorker
      treasuryBal := s.treasuryBal + s.fee
      status := .released
    }

/-- Model of fixed `LaborEscrowStore.reclaim()`. -/
def reclaim (s : State) : Option (State × CreditTarget) :=
  if s.status ≠ .funded then Option.none
  else
    let target := reclaimCredit s.payer s.amount
    let s' :=
      match target with
      | .none => { s with status := .reclaimed }
      | .treasury amt => { s with treasuryBal := s.treasuryBal + amt, status := .reclaimed }
      | .account amt => { s with payerAcctBal := s.payerAcctBal + amt, status := .reclaimed }
    some (s', target)

/-- P-LABORESCROW-01: Reclaiming a funded treasury-funded escrow with amount > 0 credits
    civic_treasury with the full amount and leaves strandedTreasuryAcct and accounts untouched. -/
theorem treasury_reclaim_credits_treasury_only
    (s : State) (hFunded : s.status = .funded) (hPayer : s.payer = .treasury) (hPos : s.amount > 0) :
    ∃ s',
      reclaim s = some (s', .treasury s.amount) ∧
      s'.treasuryBal = s.treasuryBal + s.amount ∧
      s'.strandedTreasuryAcct = s.strandedTreasuryAcct ∧
      s'.payerAcctBal = s.payerAcctBal ∧
      s'.workerAcctBal = s.workerAcctBal ∧
      s'.status = .reclaimed := by
  have hNe : s.amount ≠ 0 := Nat.ne_of_gt hPos
  refine ⟨{ s with treasuryBal := s.treasuryBal + s.amount, status := .reclaimed }, ?_⟩
  simp [reclaim, reclaimCredit, hFunded, hPayer, hNe]

/-- P-LABORESCROW-02 (normal payer): Reclaiming a funded normal-payer escrow with amount > 0
    credits the payer's nous_accounts row with the full amount and leaves civic_treasury untouched. -/
theorem normal_reclaim_credits_payer_only
    (s : State) (hFunded : s.status = .funded) (hPayer : s.payer = .normal) (hPos : s.amount > 0) :
    ∃ s',
      reclaim s = some (s', .account s.amount) ∧
      s'.payerAcctBal = s.payerAcctBal + s.amount ∧
      s'.treasuryBal = s.treasuryBal ∧
      s'.strandedTreasuryAcct = s.strandedTreasuryAcct ∧
      s'.workerAcctBal = s.workerAcctBal ∧
      s'.status = .reclaimed := by
  have hNe : s.amount ≠ 0 := Nat.ne_of_gt hPos
  refine ⟨{ s with payerAcctBal := s.payerAcctBal + s.amount, status := .reclaimed }, ?_⟩
  simp [reclaim, reclaimCredit, hFunded, hPayer, hNe]

/-- P-LABORESCROW-02 (0-wei unpaid escrow): Reclaiming a funded 0-wei escrow emits no credit
    operation, leaves all balances unchanged, and transitions status to reclaimed. -/
theorem zero_wei_reclaim_no_credit
    (s : State) (hFunded : s.status = .funded) (hZero : s.amount = 0) :
    ∃ s',
      reclaim s = some (s', .none) ∧
      s'.payerAcctBal = s.payerAcctBal ∧
      s'.workerAcctBal = s.workerAcctBal ∧
      s'.treasuryBal = s.treasuryBal ∧
      s'.strandedTreasuryAcct = s.strandedTreasuryAcct ∧
      s'.status = .reclaimed := by
  refine ⟨{ s with status := .reclaimed }, ?_⟩
  simp [reclaim, reclaimCredit, hFunded, hZero]

/-- P-LABORESCROW-03 (fundNous): Funding a normal-payer escrow conserves total wei. -/
theorem fund_nous_conserves_total
    (s s' : State) (amt fee : Nat) (h : fundNous s amt fee = some s') :
    totalWei s' = totalWei s := by
  unfold fundNous at h
  split at h
  · cases h
  · split at h
    · cases h
    · split at h
      · cases h
      · split at h
        · cases h
        · injection h with hs
          subst hs
          rename_i hStatus hAmt hFee hBal
          have hNone : s.status = .none := Classical.byContradiction hStatus
          have hLe : amt ≤ s.payerAcctBal := Nat.le_of_not_lt hBal
          simp [totalWei, heldWei, hNone]
          omega

/-- P-LABORESCROW-03 (fundTreasury): Funding a treasury escrow (including 0 wei) conserves total wei. -/
theorem fund_treasury_conserves_total
    (s s' : State) (amt : Nat) (h : fundTreasury s amt = some s') :
    totalWei s' = totalWei s := by
  unfold fundTreasury at h
  split at h
  · cases h
  · split at h
    · cases h
    · injection h with hs
      subst hs
      rename_i hStatus hBal
      have hNone : s.status = .none := Classical.byContradiction hStatus
      have hLe : amt ≤ s.treasuryBal := Nat.le_of_not_lt hBal
      simp [totalWei, heldWei, hNone]
      omega

/-- P-LABORESCROW-03 (release): Releasing a funded escrow conserves total wei. -/
theorem release_conserves_total
    (s s' : State) (h : release s = some s') :
    totalWei s' = totalWei s := by
  unfold release at h
  split at h
  · cases h
  · split at h
    · cases h
    · injection h with hs
      subst hs
      rename_i hStatus hFee
      have hFunded : s.status = .funded := Classical.byContradiction hStatus
      have hLe : s.fee ≤ s.amount := Nat.le_of_not_lt hFee
      simp [totalWei, heldWei, hFunded]
      omega

/-- P-LABORESCROW-03 (reclaim): Reclaiming a funded escrow (normal, treasury, or 0-wei) conserves total wei. -/
theorem reclaim_conserves_total
    (s s' : State) (t : CreditTarget) (h : reclaim s = some (s', t)) :
    totalWei s' = totalWei s := by
  unfold reclaim at h
  split at h
  · cases h
  · rename_i hStatus
    have hFunded : s.status = .funded := Classical.byContradiction hStatus
    by_cases hZero : s.amount = 0
    · simp [reclaimCredit, hZero] at h
      rcases h with ⟨hs, _⟩
      subst hs
      simp [totalWei, heldWei, hFunded, hZero]
    · cases hPayer : s.payer with
      | treasury =>
        simp [reclaimCredit, hZero, hPayer] at h
        rcases h with ⟨hs, _⟩
        subst hs
        simp [totalWei, heldWei, hFunded]
        omega
      | normal =>
        simp [reclaimCredit, hZero, hPayer] at h
        rcases h with ⟨hs, _⟩
        subst hs
        simp [totalWei, heldWei, hFunded]
        omega

/-- P-LABORESCROW-04: Release on any non-funded escrow is rejected. -/
theorem non_funded_release_rejected (s : State) (h : s.status ≠ .funded) :
    release s = Option.none := by
  simp [release, h]

/-- P-LABORESCROW-04: Reclaim on any non-funded escrow is rejected. -/
theorem non_funded_reclaim_rejected (s : State) (h : s.status ≠ .funded) :
    reclaim s = Option.none := by
  simp [reclaim, h]

/-- P-LABORESCROW-04: Once released or reclaimed, no subsequent release or reclaim can succeed. -/
theorem terminal_states_cannot_settle_again (s s' : State)
    (hTerminal : (release s = some s') ∨ (∃ t, reclaim s = some (s', t))) :
    release s' = Option.none ∧ reclaim s' = Option.none := by
  rcases hTerminal with hRel | ⟨t, hRec⟩
  · unfold release at hRel
    split at hRel
    · cases hRel
    · split at hRel
      · cases hRel
      · injection hRel with hs
        subst hs
        simp [release, reclaim]
  · unfold reclaim at hRec
    split at hRec
    · cases hRec
    · by_cases hZero : s.amount = 0
      · simp [reclaimCredit, hZero] at hRec
        rcases hRec with ⟨hs, _⟩
        subst hs
        simp [release, reclaim]
      · cases hPayer : s.payer with
        | treasury =>
          simp [reclaimCredit, hZero, hPayer] at hRec
          rcases hRec with ⟨hs, _⟩
          subst hs
          simp [release, reclaim]
        | normal =>
          simp [reclaimCredit, hZero, hPayer] at hRec
          rcases hRec with ⟨hs, _⟩
          subst hs
          simp [release, reclaim]

end LaborEscrow

#print axioms LaborEscrow.treasury_reclaim_credits_treasury_only
#print axioms LaborEscrow.normal_reclaim_credits_payer_only
#print axioms LaborEscrow.zero_wei_reclaim_no_credit
#print axioms LaborEscrow.fund_nous_conserves_total
#print axioms LaborEscrow.fund_treasury_conserves_total
#print axioms LaborEscrow.release_conserves_total
#print axioms LaborEscrow.reclaim_conserves_total
#print axioms LaborEscrow.non_funded_release_rejected
#print axioms LaborEscrow.non_funded_reclaim_rejected
#print axioms LaborEscrow.terminal_states_cannot_settle_again
