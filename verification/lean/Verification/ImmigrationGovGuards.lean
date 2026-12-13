namespace ImmigrationGovGuards

/-
  P-IMM-CHAL-01, P-IMM-CHAL-02, P-GOV-ENACT-01, P-GOV-ENACT-02

  Formal proofs for:
  1. Immigration ChallengeStore route gate + FIFO per-DID eviction (zero victim lockout).
  2. Government v3 legislative enactment, repeal, and cosponsor state-machine guards.
-/

-- ── 1. Immigration ChallengeStore (P-IMM-CHAL-01..02) ────────────────────────

/-- FIFO issue on a single DID's live nonce queue (oldest at head, newest at tail).
    When `q.length >= maxPerDid` (with `maxPerDid > 0`), evicts the oldest live nonce
    and appends the fresh nonce so the DID is never locked out. -/
def fifoIssue (q : List Nat) (maxPerDid : Nat) (nonce : Nat) : List Nat :=
  if maxPerDid = 0 then []
  else if q.length ≥ maxPerDid then q.tail ++ [nonce]
  else q ++ [nonce]

/-- Route-level challenge issuance: rejects non-Nous, unregistered, or revoked DIDs. -/
def routeIssue (isActiveNous : Bool) (q : List Nat) (maxPerDid : Nat) (nonce : Nat) :
    Option (List Nat) :=
  if isActiveNous then some (fifoIssue q maxPerDid nonce) else none

-- P-IMM-CHAL-01
theorem unregistered_never_allocates (q : List Nat) (maxPerDid nonce : Nat) :
    routeIssue false q maxPerDid nonce = none := by
  rfl

-- P-IMM-CHAL-02 (bound preservation)
theorem fifo_issue_preserves_bound (q : List Nat) (maxPerDid nonce : Nat)
    (hpos : maxPerDid > 0) (hb : q.length ≤ maxPerDid) :
    (fifoIssue q maxPerDid nonce).length ≤ maxPerDid := by
  unfold fifoIssue
  have hne : maxPerDid ≠ 0 := Nat.ne_of_gt hpos
  simp only [hne, ↓reduceIte]
  split
  · rename_i hge
    cases q with
    | nil =>
      simp at hge
      omega
    | cons hd tl =>
      simp at hb ⊢
      omega
  · rename_i hlt
    simp
    omega

-- P-IMM-CHAL-02 (no victim lockout: active Nous always receives a fresh consumable nonce)
theorem fifo_issue_never_locks_out (q : List Nat) (maxPerDid nonce : Nat)
    (hpos : maxPerDid > 0) :
    ∃ q', routeIssue true q maxPerDid nonce = some q' ∧ nonce ∈ q' := by
  refine ⟨fifoIssue q maxPerDid nonce, rfl, ?_⟩
  unfold fifoIssue
  have hne : maxPerDid ≠ 0 := Nat.ne_of_gt hpos
  simp only [hne, ↓reduceIte]
  split <;> simp

-- P-IMM-CHAL-02 (FIFO eviction drops oldest element at cap)
theorem fifo_issue_evicts_oldest_at_cap (hd : Nat) (tl : List Nat) (maxPerDid nonce : Nat)
    (hcap : (hd :: tl).length = maxPerDid) :
    fifoIssue (hd :: tl) maxPerDid nonce = tl ++ [nonce] := by
  unfold fifoIssue
  rw [← hcap]
  simp

-- ── 2. Government v3 legislative state machine (P-GOV-ENACT-01..02) ──────────

inductive BillStatus where
  | drafted
  | cosponsored
  | in_session
  | enacted
  | rejected
  | withdrawn
  deriving DecidableEq

inductive ProposalState where
  | open_vote
  | tallied_passed
  | tallied_rejected
  | tallied_quorum_fail
  deriving DecidableEq

inductive LawStatus where
  | active
  | repealed
  deriving DecidableEq

structure Bill where
  status : BillStatus
  proposalId : Option Nat
  deriving DecidableEq

/-- Guard for POST /api/v1/gov/law/enact when governanceStore is wired. -/
def canEnact (bill : Bill) (proposal : Option ProposalState)
    (supersedesId : Option Nat) (supersededLaw : Option LawStatus) : Bool :=
  let billOk := bill.status == .in_session && bill.proposalId.isSome
  let propOk := proposal == some .tallied_passed
  let supOk := match supersedesId with
    | none => true
    | some _ => supersededLaw == some .active
  billOk && propOk && supOk

/-- Guard for POST /api/v1/gov/law/:id/repeal. -/
def canRepeal (law : Option LawStatus) (repealingBillExists : Bool) : Bool :=
  law == some .active && repealingBillExists

/-- Guard for POST /api/v1/gov/bill/:id/cosponsor. -/
def canCosponsor (status : BillStatus) : Bool :=
  status == .drafted || status == .cosponsored

-- P-GOV-ENACT-01 (enacting requires in_session, linked proposal, passed tally, and active superseded law)
theorem enact_requires_valid_state (bill : Bill) (proposal : Option ProposalState)
    (supersedesId : Option Nat) (supersededLaw : Option LawStatus)
    (h : canEnact bill proposal supersedesId supersededLaw = true) :
    bill.status = .in_session ∧
    bill.status ≠ .enacted ∧
    bill.proposalId.isSome = true ∧
    proposal = some .tallied_passed ∧
    (supersedesId.isSome = true → supersededLaw = some .active) := by
  unfold canEnact at h
  simp only [Bool.and_eq_true, beq_iff_eq] at h
  obtain ⟨⟨⟨hst, hpid⟩, hprop⟩, hsup⟩ := h
  refine ⟨hst, ?_, hpid, hprop, ?_⟩
  · rw [hst]; decide
  · intro hsome
    cases supersedesId with
    | none => simp at hsome
    | some _ =>
      simp only [beq_iff_eq] at hsup
      exact hsup

-- P-GOV-ENACT-01 (already-enacted bill is always refused)
theorem enact_refuses_already_enacted (pid : Option Nat) (proposal : Option ProposalState)
    (supersedesId : Option Nat) (supersededLaw : Option LawStatus) :
    canEnact { status := .enacted, proposalId := pid } proposal supersedesId supersededLaw = false := by
  simp [canEnact]

-- P-GOV-ENACT-01 (unlinked bill without proposal_id is always refused)
theorem enact_refuses_unlinked (st : BillStatus) (proposal : Option ProposalState)
    (supersedesId : Option Nat) (supersededLaw : Option LawStatus) :
    canEnact { status := st, proposalId := none } proposal supersedesId supersededLaw = false := by
  simp [canEnact]

-- P-GOV-ENACT-02 (repeal refuses missing repealing_bill_id)
theorem repeal_refuses_missing_bill (law : Option LawStatus) :
    canRepeal law false = false := by
  simp [canRepeal]

-- P-GOV-ENACT-02 (repeal requires active law and existing repealing bill)
theorem repeal_requires_active_and_bill (law : Option LawStatus) (repExists : Bool)
    (h : canRepeal law repExists = true) :
    law = some .active ∧ repExists = true := by
  unfold canRepeal at h
  simp only [Bool.and_eq_true, beq_iff_eq] at h
  exact h

-- P-GOV-ENACT-02 (cosponsor only permitted on drafted or cosponsored bills)
theorem cosponsor_only_open_bills (st : BillStatus) (h : canCosponsor st = true) :
    st = .drafted ∨ st = .cosponsored := by
  unfold canCosponsor at h
  simp only [Bool.or_eq_true, beq_iff_eq] at h
  exact h

#print axioms unregistered_never_allocates
#print axioms fifo_issue_preserves_bound
#print axioms fifo_issue_never_locks_out
#print axioms fifo_issue_evicts_oldest_at_cap
#print axioms enact_requires_valid_state
#print axioms enact_refuses_already_enacted
#print axioms enact_refuses_unlinked
#print axioms repeal_refuses_missing_bill
#print axioms repeal_requires_active_and_bill
#print axioms cosponsor_only_open_bills

end ImmigrationGovGuards
