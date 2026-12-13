/-
Constitutional Polis Legislation state machine (Phase 46 / CIVGOV-01..06).
P-GOVBILL-01, P-GOVBILL-02, P-GOVBILL-03, P-GOVBILL-04, P-GOVBILL-05.

  grid/src/gov/gov-bill-store.ts
  grid/src/api/routes/gov.ts
-/

namespace GovBill

inductive BillStatus where
  | drafted
  | cosponsored
  | inSession
  | enacted
  | rejected
  | withdrawn
  deriving DecidableEq, Repr

inductive SessionStatus where
  | open
  | closed
  deriving DecidableEq, Repr

inductive SessionOutcome where
  | advancedToVote
  | withdrawn
  deriving DecidableEq, Repr

inductive LawStatus where
  | active
  | repealed
  deriving DecidableEq, Repr

structure Bill where
  authorId : Nat
  status : BillStatus
  cosponsors : List Nat
  proposalId : Option Nat
  deriving DecidableEq, Repr

structure Session where
  status : SessionStatus
  openedAtTick : Nat
  debateDeadlineTick : Nat
  closedAtTick : Option Nat
  outcome : Option SessionOutcome
  deriving DecidableEq, Repr

structure Law where
  billId : Nat
  enactedAtTick : Nat
  status : LawStatus
  repealedAtTick : Option Nat
  repealingBillId : Option Nat
  deriving DecidableEq, Repr

inductive CosponsorResult where
  | ok (updated : Bill) (count : Nat) (eligible : Bool) (auditEmitted : Bool)
  | selfCosponsor
  | duplicateCosponsor
  deriving DecidableEq, Repr

/-- Exact mirror of `POST /api/v1/gov/bill/:id/cosponsor` + `GovBillStore.addCosponsor`. -/
def cosponsorBill (b : Bill) (did : Nat) (threshold : Nat) : CosponsorResult :=
  if did == b.authorId then
    .selfCosponsor
  else if did ∈ b.cosponsors then
    .duplicateCosponsor
  else
    let nextCosponsors := did :: b.cosponsors
    let nextCount := nextCosponsors.length
    let eligible := decide (nextCount ≥ threshold)
    let nextStatus := if eligible && b.status == .drafted then .cosponsored else b.status
    .ok { b with cosponsors := nextCosponsors, status := nextStatus } nextCount eligible true

inductive OpenSessionResult where
  | ok (updatedBill : Bill) (session : Session) (auditEmitted : Bool)
  | billNotCosponsored
  deriving DecidableEq, Repr

/-- Exact mirror of `POST /api/v1/gov/session/open`. -/
def openSession (b : Bill) (currentTick : Nat) (window : Nat) : OpenSessionResult :=
  if b.status != .cosponsored then
    .billNotCosponsored
  else
    let s : Session := {
      status := .open
      openedAtTick := currentTick
      debateDeadlineTick := currentTick + window
      closedAtTick := none
      outcome := none
    }
    .ok { b with status := .inSession } s true

/-- Exact mirror of `POST /api/v1/gov/session/:id/argument` gate (never emits audit). -/
def canPostArgument (s : Session) (currentTick : Nat) : Bool :=
  s.status == .open && decide (currentTick ≤ s.debateDeadlineTick)

inductive CloseSessionResult where
  | ok (updatedSession : Session) (updatedBill : Bill) (auditEmitted : Bool)
  | sessionNotOpen
  deriving DecidableEq, Repr

/-- Exact mirror of `POST /api/v1/gov/session/close`. -/
def closeSession (s : Session) (b : Bill) (outcome : SessionOutcome)
    (proposalId : Option Nat) (currentTick : Nat) : CloseSessionResult :=
  if s.status != .open then
    .sessionNotOpen
  else
    let s' : Session := {
      s with
      status := .closed
      outcome := some outcome
      closedAtTick := some currentTick
    }
    let b' : Bill :=
      match outcome, proposalId with
      | .advancedToVote, some pid => { b with proposalId := some pid }
      | _, _ => b
    .ok s' b' true

/-- Exact mirror of `POST /api/v1/gov/law/enact`. -/
def enactLaw (billId : Nat) (b : Bill) (currentTick : Nat) : Bill × Law × Bool :=
  let l : Law := {
    billId := billId
    enactedAtTick := currentTick
    status := .active
    repealedAtTick := none
    repealingBillId := none
  }
  ({ b with status := .enacted }, l, true)

inductive RepealResult where
  | ok (updatedLaw : Law) (auditEmitted : Bool)
  | lawNotActive
  deriving DecidableEq, Repr

/-- Exact mirror of `POST /api/v1/gov/law/:id/repeal`. -/
def repealLaw (l : Law) (repealingBillId : Nat) (currentTick : Nat) : RepealResult :=
  if l.status != .active then
    .lawNotActive
  else
    .ok {
      l with
      status := .repealed
      repealedAtTick := some currentTick
      repealingBillId := some repealingBillId
    } true

/-- Exact mirror of `GovBillStore.getActiveLaws`. -/
def activeLaws (laws : List Law) : List Law :=
  laws.filter (fun l => l.status == .active)

/-- P-GOVBILL-01a: Author can never co-sponsor their own bill. -/
theorem self_cosponsor_rejected (b : Bill) (threshold : Nat) :
    cosponsorBill b b.authorId threshold = .selfCosponsor := by
  unfold cosponsorBill
  simp

/-- P-GOVBILL-01b: Duplicate co-sponsor is always rejected. -/
theorem duplicate_cosponsor_rejected (b : Bill) (did threshold : Nat)
    (hNe : did ≠ b.authorId) (hMem : did ∈ b.cosponsors) :
    cosponsorBill b did threshold = .duplicateCosponsor := by
  unfold cosponsorBill
  have hBeq : (did == b.authorId) = false := beq_false_of_ne hNe
  simp [hBeq, hMem]

/-- P-GOVBILL-01c: Accepted co-sponsor raises count by 1 and transitions drafted -> cosponsored iff count >= threshold. -/
theorem cosponsor_threshold_gate (b : Bill) (did threshold : Nat) (b' : Bill) (cnt : Nat) (elig aud : Bool)
    (hDraft : b.status = .drafted)
    (hOk : cosponsorBill b did threshold = .ok b' cnt elig aud) :
    cnt = b.cosponsors.length + 1 ∧
    (b'.status = .cosponsored ↔ cnt ≥ threshold) ∧
    aud = true := by
  unfold cosponsorBill at hOk
  by_cases hSelf : did == b.authorId
  · simp [hSelf] at hOk
  · by_cases hDup : did ∈ b.cosponsors
    · simp [hSelf, hDup] at hOk
    · simp [hSelf, hDup, hDraft] at hOk
      rcases hOk with ⟨rfl, rfl, rfl, rfl⟩
      constructor
      · rfl
      · constructor
        · by_cases hGe : b.cosponsors.length + 1 ≥ threshold
          · simp [hGe]
          · simp [hGe]
        · rfl

/-- P-GOVBILL-02: Session opens iff bill.status = cosponsored, moves bill to inSession, and sets deadline > openedAtTick. -/
theorem open_session_requires_cosponsored (b : Bill) (t w : Nat) (b' : Bill) (s : Session) (aud : Bool)
    (hW : w > 0)
    (hOk : openSession b t w = .ok b' s aud) :
    b.status = .cosponsored ∧
    b'.status = .inSession ∧
    s.status = .open ∧
    s.debateDeadlineTick > s.openedAtTick ∧
    aud = true := by
  unfold openSession at hOk
  cases hSt : b.status <;> simp [hSt] at hOk
  rcases hOk with ⟨rfl, rfl, rfl⟩
  refine ⟨rfl, rfl, rfl, ?_, rfl⟩
  dsimp
  omega

/-- P-GOVBILL-03a: Closed session blocks arguments and second close. -/
theorem closed_session_absorbing (s : Session) (b : Bill) (o : SessionOutcome) (pid : Option Nat) (t : Nat)
    (hClosed : s.status = .closed) :
    canPostArgument s t = false ∧ closeSession s b o pid t = .sessionNotOpen := by
  unfold canPostArgument closeSession
  simp [hClosed]

/-- P-GOVBILL-03b: Arguments after debate_deadline_tick are rejected. -/
theorem argument_after_deadline_rejected (s : Session) (t : Nat)
    (hPast : t > s.debateDeadlineTick) :
    canPostArgument s t = false := by
  unfold canPostArgument
  have hNotLe : ¬ (t ≤ s.debateDeadlineTick) := by omega
  simp [hNotLe]

/-- P-GOVBILL-03c: Closing with withdrawn never links proposal_id. -/
theorem withdrawn_close_never_links_proposal (s : Session) (b : Bill) (pid : Option Nat) (t : Nat)
    (s' : Session) (b' : Bill) (aud : Bool)
    (hOk : closeSession s b .withdrawn pid t = .ok s' b' aud) :
    b'.proposalId = b.proposalId ∧ s'.status = .closed ∧ aud = true := by
  unfold closeSession at hOk
  cases hSt : s.status <;> simp [hSt] at hOk
  rcases hOk with ⟨rfl, rfl, rfl⟩
  exact ⟨rfl, rfl, rfl⟩

/-- P-GOVBILL-04a: Enacting a law creates an active law and marks the bill enacted; repealing requires active and blocks double-repeal. -/
theorem law_enact_and_repeal_absorbing (billId repId t1 t2 : Nat) (b : Bill) :
    let (b', l, aud1) := enactLaw billId b t1
    b'.status = .enacted ∧ l.status = .active ∧ aud1 = true ∧
    ∃ l', repealLaw l repId t2 = .ok l' true ∧
          l'.status = .repealed ∧
          l'.repealingBillId = some repId ∧
          repealLaw l' repId (t2 + 1) = .lawNotActive := by
  unfold enactLaw repealLaw
  simp

/-- P-GOVBILL-04b: activeLaws returns exclusively active laws. -/
theorem active_laws_only_active (laws : List Law) (l : Law)
    (hMem : l ∈ activeLaws laws) :
    l.status = .active := by
  unfold activeLaws at hMem
  simp only [List.mem_filter, beq_iff_eq] at hMem
  exact hMem.2

/-- P-GOVBILL-05: Every accepted audited mutation emits an audit flag, whereas refused mutations return error variants (no audit). -/
theorem refused_open_and_repeal_emit_no_audit (b : Bill) (l : Law) (t w repId : Nat)
    (hNotCos : b.status ≠ .cosponsored) (hNotAct : l.status ≠ .active) :
    openSession b t w = .billNotCosponsored ∧ repealLaw l repId t = .lawNotActive := by
  unfold openSession repealLaw
  have h1 : (b.status != .cosponsored) = true := by
    cases h : b.status <;> simp_all
  have h2 : (l.status != .active) = true := by
    cases h : l.status <;> simp_all
  simp [h1, h2]

#print axioms self_cosponsor_rejected
#print axioms duplicate_cosponsor_rejected
#print axioms cosponsor_threshold_gate
#print axioms open_session_requires_cosponsored
#print axioms closed_session_absorbing
#print axioms argument_after_deadline_rejected
#print axioms withdrawn_close_never_links_proposal
#print axioms law_enact_and_repeal_absorbing
#print axioms active_laws_only_active
#print axioms refused_open_and_repeal_emit_no_audit

end GovBill
