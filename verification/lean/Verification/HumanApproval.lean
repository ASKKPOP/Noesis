/-
O2a / O2b / W — Human-in-the-loop approval gate.
P-APPROVAL-01, P-APPROVAL-02, P-APPROVAL-03, P-APPROVAL-04, P-APPROVAL-05.

  grid/src/economy/approval-store.ts
  grid/src/api/routes/approvals.ts
-/

namespace HumanApproval

inductive ApprovalStatus where
  | pending
  | approved
  | rejected
  | expired
  deriving DecidableEq, Repr

inductive ResolveTarget where
  | approve
  | reject
  deriving DecidableEq, Repr

inductive AuditEvent where
  | none
  | requested
  | granted
  | denied
  deriving DecidableEq, Repr

structure Approval where
  nousId : Nat
  humanId : Nat
  createdTick : Nat
  deadlineTick : Nat
  status : ApprovalStatus
  resolvedTick : Option Nat
  deriving DecidableEq, Repr

inductive RequestOutcome where
  | created (row : Approval) (event : AuditEvent)
  | cannotSelfApprove
  | invalidDeadline
  deriving DecidableEq, Repr

inductive ResolveOutcome where
  | resolved (row : Approval) (event : AuditEvent)
  | expired (row : Approval)
  | notPending
  | notYourApproval
  | cannotSelfApprove
  deriving DecidableEq, Repr

def isTerminal : ApprovalStatus → Bool
  | .pending => false
  | .approved => true
  | .rejected => true
  | .expired => true

/-- Exact mirror of `ApprovalStore.requestApproval` self-approval and deadline guards. -/
def requestStep (nousId humanId currentTick deadlineTick : Nat) : RequestOutcome :=
  if humanId == nousId then
    .cannotSelfApprove
  else if deadlineTick > currentTick then
    .created {
      nousId := nousId
      humanId := humanId
      createdTick := currentTick
      deadlineTick := deadlineTick
      status := .pending
      resolvedTick := none
    } .requested
  else
    .invalidDeadline

/-- Exact mirror of `ApprovalStore.resolve` inside the `FOR UPDATE` transaction. -/
def resolveStep (a : Approval) (callerHumanId : Nat) (target : ResolveTarget) (currentTick : Nat) : ResolveOutcome :=
  match a.status with
  | .pending =>
      if callerHumanId != a.humanId then
        .notYourApproval
      else if a.humanId == a.nousId then
        .cannotSelfApprove
      else if currentTick > a.deadlineTick then
        .expired { a with status := .expired, resolvedTick := some currentTick }
      else
        match target with
        | .approve =>
            .resolved { a with status := .approved, resolvedTick := some currentTick } .granted
        | .reject =>
            .resolved { a with status := .rejected, resolvedTick := some currentTick } .denied
  | _ => .notPending

/-- Audit event emitted by a resolve outcome (`expired` and errors emit `.none`). -/
def resolveAudit : ResolveOutcome → AuditEvent
  | .resolved _ ev => ev
  | .expired _ => .none
  | .notPending => .none
  | .notYourApproval => .none
  | .cannotSelfApprove => .none

/-- P-APPROVAL-01: Any terminal approval (`approved`, `rejected`, `expired`) is absorbing
    and refuses all further `approve` / `reject` calls with `.notPending` and no audit event. -/
theorem terminal_states_absorbing (a : Approval) (caller : Nat) (target : ResolveTarget) (tick : Nat)
    (hTerm : isTerminal a.status = true) :
    resolveStep a caller target tick = .notPending ∧
    resolveAudit (resolveStep a caller target tick) = .none := by
  cases hSt : a.status <;> simp [isTerminal, hSt] at hTerm
  all_goals simp [resolveStep, resolveAudit, hSt]

/-- P-APPROVAL-02: Past `deadlineTick`, a pending approval can NEVER become `approved` or `rejected`;
    an authorized non-self caller transitions it cleanly to `.expired` with zero audit emission. -/
theorem expired_cannot_be_approved (a : Approval) (caller : Nat) (target : ResolveTarget) (tick : Nat)
    (hPend : a.status = .pending) (hOwner : caller = a.humanId)
    (hDistinct : a.humanId ≠ a.nousId) (hLate : tick > a.deadlineTick) :
    resolveStep a caller target tick = .expired { a with status := .expired, resolvedTick := some tick } ∧
    resolveAudit (resolveStep a caller target tick) = .none := by
  have hBeq : (a.humanId == a.nousId) = false := beq_false_of_ne hDistinct
  simp [resolveStep, resolveAudit, hPend, hOwner, hBeq, hLate]

/-- P-APPROVAL-02: Any `.resolved` outcome implies `currentTick ≤ a.deadlineTick`. -/
theorem approved_implies_within_deadline (a a' : Approval) (caller : Nat) (target : ResolveTarget)
    (tick : Nat) (ev : AuditEvent)
    (hRes : resolveStep a caller target tick = .resolved a' ev) :
    tick ≤ a.deadlineTick := by
  unfold resolveStep at hRes
  cases hSt : a.status <;> simp [hSt] at hRes
  by_cases hAuth : caller = a.humanId
  · subst hAuth
    simp at hRes
    by_cases hSelf : a.humanId = a.nousId
    · simp [hSelf] at hRes
    · simp [hSelf] at hRes
      by_cases hLate : tick > a.deadlineTick
      · simp [hLate] at hRes
      · omega
  · simp [hAuth] at hRes

/-- P-APPROVAL-03: Inside the `FOR UPDATE` transaction, any actor other than `a.humanId` is refused
    with `.notYourApproval` before any expiry or status transition, emitting no audit event. -/
theorem wrong_human_refused (a : Approval) (caller : Nat) (target : ResolveTarget) (tick : Nat)
    (hPend : a.status = .pending) (hNe : caller ≠ a.humanId) :
    resolveStep a caller target tick = .notYourApproval ∧
    resolveAudit (resolveStep a caller target tick) = .none := by
  have hBne : (caller != a.humanId) = true := by simp [bne_iff_ne, hNe]
  simp [resolveStep, resolveAudit, hPend, hBne]

/-- P-APPROVAL-03: Every state-mutating outcome (`.resolved` or `.expired`) requires `caller = a.humanId`. -/
theorem resolve_requires_owner (a : Approval) (caller : Nat) (target : ResolveTarget) (tick : Nat)
    (hNotErr : resolveStep a caller target tick ≠ .notPending ∧
               resolveStep a caller target tick ≠ .notYourApproval ∧
               resolveStep a caller target tick ≠ .cannotSelfApprove) :
    caller = a.humanId := by
  by_cases hEq : caller = a.humanId
  · exact hEq
  · exfalso
    cases hSt : a.status
    · have h := (wrong_human_refused a caller target tick hSt hEq).1
      exact hNotErr.2.1 h
    · exact hNotErr.1 (by simp [resolveStep, hSt])
    · exact hNotErr.1 (by simp [resolveStep, hSt])
    · exact hNotErr.1 (by simp [resolveStep, hSt])

/-- P-APPROVAL-04: `requestStep` creates a pending approval iff `humanId ≠ nousId ∧ deadlineTick > currentTick`. -/
theorem request_requires_future_deadline (nousId humanId currentTick deadlineTick : Nat) :
    (∃ row ev, requestStep nousId humanId currentTick deadlineTick = .created row ev) ↔
      (humanId ≠ nousId ∧ deadlineTick > currentTick) := by
  unfold requestStep
  by_cases hSelf : humanId = nousId
  · simp [hSelf]
  · simp [hSelf]
    by_cases h : deadlineTick > currentTick
    · simp [h]
    · simp [h]

/-- P-APPROVAL-04: Audit-status correspondence — `.resolved` emits `.granted` iff status is `.approved`
    and `.denied` iff status is `.rejected`. -/
theorem audit_iff_resolved_outcome (a a' : Approval) (caller : Nat) (target : ResolveTarget)
    (tick : Nat) (ev : AuditEvent)
    (hRes : resolveStep a caller target tick = .resolved a' ev) :
    (a'.status = .approved ↔ ev = .granted) ∧
    (a'.status = .rejected ↔ ev = .denied) := by
  unfold resolveStep at hRes
  cases hSt : a.status <;> simp [hSt] at hRes
  by_cases hAuth : caller = a.humanId
  · subst hAuth
    simp at hRes
    by_cases hSelf : a.humanId = a.nousId
    · simp [hSelf] at hRes
    · simp [hSelf] at hRes
      by_cases hLate : tick > a.deadlineTick
      · simp [hLate] at hRes
      · simp [hLate] at hRes
        cases target <;> simp at hRes <;> rcases hRes with ⟨rfl, rfl⟩ <;> simp
  · simp [hAuth] at hRes

/-- P-APPROVAL-05: A Nous naming itself as `humanId` is always refused with `.cannotSelfApprove`. -/
theorem self_request_refused (nousId currentTick deadlineTick : Nat) :
    requestStep nousId nousId currentTick deadlineTick = .cannotSelfApprove := by
  simp [requestStep]

/-- P-APPROVAL-05: Defense-in-depth inside `FOR UPDATE` — a self-referential row (`humanId = nousId`)
    is always refused with `.cannotSelfApprove` and emits zero audit events. -/
theorem self_resolve_refused (a : Approval) (target : ResolveTarget) (tick : Nat)
    (hPend : a.status = .pending) (hSelf : a.humanId = a.nousId) :
    resolveStep a a.humanId target tick = .cannotSelfApprove ∧
    resolveAudit (resolveStep a a.humanId target tick) = .none := by
  simp [resolveStep, resolveAudit, hPend, hSelf]

/-- P-APPROVAL-05: Any `.resolved` outcome guarantees `caller = a.humanId ∧ caller ≠ a.nousId ∧ a.humanId ≠ a.nousId`. -/
theorem resolved_never_self_approved (a a' : Approval) (caller : Nat) (target : ResolveTarget)
    (tick : Nat) (ev : AuditEvent)
    (hRes : resolveStep a caller target tick = .resolved a' ev) :
    caller = a.humanId ∧ caller ≠ a.nousId ∧ a.humanId ≠ a.nousId := by
  unfold resolveStep at hRes
  cases hSt : a.status <;> simp [hSt] at hRes
  by_cases hAuth : caller = a.humanId
  · subst hAuth
    simp at hRes
    by_cases hSelf : a.humanId = a.nousId
    · simp [hSelf] at hRes
    · exact ⟨rfl, hSelf, hSelf⟩
  · simp [hAuth] at hRes

#print axioms terminal_states_absorbing
#print axioms expired_cannot_be_approved
#print axioms approved_implies_within_deadline
#print axioms wrong_human_refused
#print axioms resolve_requires_owner
#print axioms request_requires_future_deadline
#print axioms audit_iff_resolved_outcome
#print axioms self_request_refused
#print axioms self_resolve_refused
#print axioms resolved_never_self_approved

end HumanApproval
