/-
  Wave-D1 Security & Atomicity Guards:
    - P-FIREHOSE-AUTH-01: Brain firehose iss->sub binding & frozen-DID rejection
    - P-ACCTLINK-ROTATE-01: AccountLink recency ordering across Grid restarts
    - P-GOV-ATOMIC-01: DB-level atomic proposal tally guard (at-most-once)
    - P-GOV-ATOMIC-02: DB-level atomic ballot reveal guard (at-most-once)
    - P-NOUSREQ-AUTH-01: Legacy /portal/api/v1/nous/request spoofing/founding/ownership guard
-/

namespace WaveD1

-- ============================================================================
-- Part 1: P-FIREHOSE-AUTH-01 — Brain Firehose Auth & Frozen Guard
-- ============================================================================

structure FirehoseReq where
  sub : Nat
  boundCivic : Option Nat
  civicActive : Bool
  frozen : Bool
  deriving Repr, DecidableEq

inductive FirehoseVerdict where
  | allow
  | close4401
  | close4403
  deriving Repr, DecidableEq

def checkFirehose (r : FirehoseReq) : FirehoseVerdict :=
  match r.boundCivic with
  | none => .close4401
  | some c =>
    if !r.civicActive || c != r.sub then .close4401
    else if r.frozen then .close4403
    else .allow

theorem firehose_allow_iff (r : FirehoseReq) :
    checkFirehose r = .allow ↔
      r.boundCivic = some r.sub ∧ r.civicActive = true ∧ r.frozen = false := by
  unfold checkFirehose
  cases hb : r.boundCivic with
  | none => simp
  | some c =>
    cases ha : r.civicActive <;> cases hf : r.frozen <;> simp
    by_cases hcs : c = r.sub <;> simp [hcs]

theorem firehose_reject_spoof (r : FirehoseReq) (c : Nat)
    (hb : r.boundCivic = some c) (hne : c ≠ r.sub) :
    checkFirehose r = .close4401 := by
  unfold checkFirehose
  simp [hb, hne]

theorem firehose_reject_frozen (r : FirehoseReq)
    (hb : r.boundCivic = some r.sub) (ha : r.civicActive = true) (hf : r.frozen = true) :
    checkFirehose r = .close4403 := by
  unfold checkFirehose
  simp [hb, ha, hf]

-- ============================================================================
-- Part 2: P-ACCTLINK-ROTATE-01 — AccountLink Recency Across Restarts
-- ============================================================================

structure LinkRow where
  wallet : Nat
  createdAt : Nat
  verifiedTick : Nat
  deriving Repr, DecidableEq

def rowNewer (a b : LinkRow) : Bool :=
  decide (a.createdAt > b.createdAt) || (a.createdAt == b.createdAt && decide (a.verifiedTick >= b.verifiedTick))

def pickLatest (a b : LinkRow) : LinkRow :=
  if rowNewer a b then a else b

theorem acct_latest_after_restart (oldRow newRow : LinkRow)
    (hts : newRow.createdAt > oldRow.createdAt) :
    pickLatest newRow oldRow = newRow := by
  unfold pickLatest rowNewer
  simp [hts]

theorem acct_relink_refreshes (a b : LinkRow) (ts' tick' : Nat)
    (hts : ts' > b.createdAt) :
    pickLatest { a with createdAt := ts', verifiedTick := tick' } b =
      { a with createdAt := ts', verifiedTick := tick' } := by
  exact acct_latest_after_restart b { a with createdAt := ts', verifiedTick := tick' } hts

-- ============================================================================
-- Part 3: P-GOV-ATOMIC-01..02 — Atomic Tally & Ballot Reveal Guards
-- ============================================================================

structure GovState where
  openProp : Bool
  tallies : Nat
  revealed : Bool
  reveals : Nat
  deriving Repr, DecidableEq

def atomicTally (s : GovState) : GovState :=
  if s.openProp then { s with openProp := false, tallies := s.tallies + 1 } else s

def atomicReveal (s : GovState) : GovState :=
  if !s.revealed then { s with revealed := true, reveals := s.reveals + 1 } else s

inductive GovOp where
  | tally
  | reveal
  deriving Repr, DecidableEq

def applyGovOp (s : GovState) : GovOp → GovState
  | .tally => atomicTally s
  | .reveal => atomicReveal s

def runGovOps (s : GovState) (ops : List GovOp) : GovState :=
  ops.foldl applyGovOp s

def govInv (s : GovState) : Prop :=
  (s.openProp = true → s.tallies = 0) ∧
  (s.openProp = false → s.tallies = 1) ∧
  (s.revealed = false → s.reveals = 0) ∧
  (s.revealed = true → s.reveals = 1)

theorem govInv_step (s : GovState) (op : GovOp) (h : govInv s) :
    govInv (applyGovOp s op) := by
  rcases h with ⟨h1, h2, h3, h4⟩
  cases op with
  | tally =>
    unfold applyGovOp atomicTally
    cases ho : s.openProp with
    | false => exact ⟨h1, h2, h3, h4⟩
    | true =>
      have ht0 : s.tallies = 0 := h1 ho
      exact ⟨by simp, fun _ => by simp [ht0], h3, h4⟩
  | reveal =>
    unfold applyGovOp atomicReveal
    cases hr : s.revealed with
    | true => exact ⟨h1, h2, h3, h4⟩
    | false =>
      have hr0 : s.reveals = 0 := h3 hr
      exact ⟨h1, h2, by simp, fun _ => by simp [hr0]⟩

theorem gov_trace_inv (ops : List GovOp) :
    govInv (runGovOps ⟨true, 0, false, 0⟩ ops) := by
  unfold runGovOps
  suffices ∀ s, govInv s → govInv (ops.foldl applyGovOp s) by
    exact this ⟨true, 0, false, 0⟩ ⟨fun _ => rfl, by simp, fun _ => rfl, by simp⟩
  induction ops with
  | nil => intro s hs; exact hs
  | cons op rest ih =>
    intro s hs
    exact ih (applyGovOp s op) (govInv_step s op hs)

theorem gov_tally_once (ops : List GovOp) :
    (runGovOps ⟨true, 0, false, 0⟩ ops).tallies ≤ 1 := by
  have ⟨h1, h2, _, _⟩ := gov_trace_inv ops
  cases ho : (runGovOps ⟨true, 0, false, 0⟩ ops).openProp with
  | true => rw [h1 ho]; decide
  | false => rw [h2 ho]; decide

theorem gov_reveal_once (ops : List GovOp) :
    (runGovOps ⟨true, 0, false, 0⟩ ops).reveals ≤ 1 := by
  have ⟨_, _, h3, h4⟩ := gov_trace_inv ops
  cases hr : (runGovOps ⟨true, 0, false, 0⟩ ops).revealed with
  | false => rw [h3 hr]; decide
  | true => rw [h4 hr]; decide

-- ============================================================================
-- Part 4: P-NOUSREQ-AUTH-01 — Legacy /portal/api/v1/nous/request Guard
-- ============================================================================

structure NousReq where
  sessionDid : Nat
  claimedOp : Nat
  isFounding : Bool
  isOwner : Bool
  deriving Repr, DecidableEq

inductive NousReqVerdict where
  | accepted (registrantDid : Nat)
  | rejected403
  deriving Repr, DecidableEq

def checkNousReq (r : NousReq) : NousReqVerdict :=
  if r.isFounding then .rejected403
  else if r.claimedOp != r.sessionDid then .rejected403
  else if !r.isOwner then .rejected403
  else .accepted r.sessionDid

theorem nous_req_accept_iff (r : NousReq) (reg : Nat) :
    checkNousReq r = .accepted reg ↔
      r.isFounding = false ∧ r.claimedOp = r.sessionDid ∧ r.isOwner = true ∧ reg = r.sessionDid := by
  unfold checkNousReq
  cases hf : r.isFounding <;> cases ho : r.isOwner <;> simp
  by_cases hc : r.claimedOp = r.sessionDid <;> simp [hc, eq_comm]

theorem nous_req_reject_founding (r : NousReq) (hf : r.isFounding = true) :
    checkNousReq r = .rejected403 := by
  unfold checkNousReq
  simp [hf]

theorem nous_req_reject_spoof (r : NousReq) (hne : r.claimedOp ≠ r.sessionDid) :
    checkNousReq r = .rejected403 := by
  unfold checkNousReq
  cases hf : r.isFounding <;> simp [hne]

theorem nous_req_reject_non_owner (r : NousReq) (ho : r.isOwner = false) :
    checkNousReq r = .rejected403 := by
  unfold checkNousReq
  cases hf : r.isFounding <;> by_cases hc : r.claimedOp = r.sessionDid <;> simp [hc, ho]

#print axioms firehose_allow_iff
#print axioms firehose_reject_spoof
#print axioms firehose_reject_frozen
#print axioms acct_latest_after_restart
#print axioms acct_relink_refreshes
#print axioms gov_tally_once
#print axioms gov_reveal_once
#print axioms nous_req_accept_iff
#print axioms nous_req_reject_founding
#print axioms nous_req_reject_spoof
#print axioms nous_req_reject_non_owner

end WaveD1
