/-
Phase 53 Portal Grid Approval Workflow (P-GRIDAPP-01..03).

Models:
  grid/src/portal-workflows/grid-approval-store.ts
  grid/src/portal-workflows/grid-approval-types.ts
  grid/src/api/routes/portal-grid-approval.ts
-/

namespace GridApproval

def quarterTicks : Nat := 259200
def quarterLimit : Nat := 2

inductive GridStatus where
  | pendingReview
  | approved
  | rejected
  deriving DecidableEq, Repr

inductive Decision where
  | approve
  | reject
  deriving DecidableEq, Repr

inductive CallerTier where
  | government
  | civicMember
  | none
  deriving DecidableEq, Repr

structure GridRequest where
  requestId : Nat
  status : GridStatus
  decidedTick : Option Nat
  deriving DecidableEq, Repr

structure ApprovalState where
  requests : List GridRequest
  currentTick : Nat
  auditRequested : Nat
  auditApproved : Nat
  auditRejected : Nat
  deriving DecidableEq, Repr

def inQuarter (t decidedTick : Nat) : Bool :=
  decide (decidedTick + quarterTicks ≥ t ∧ decidedTick ≤ t)

def isApprovedInQuarter (t : Nat) (r : GridRequest) : Bool :=
  match r.status, r.decidedTick with
  | .approved, some dt => inQuarter t dt
  | _, _ => false

def approvalsInQuarter (reqs : List GridRequest) (t : Nat) : Nat :=
  (reqs.filter (isApprovedInQuarter t)).length

def countByStatus (reqs : List GridRequest) (st : GridStatus) : Nat :=
  (reqs.filter fun r => decide (r.status = st)).length

def hasRequest (reqs : List GridRequest) (id : Nat) : Bool :=
  reqs.any fun r => r.requestId == id

def findRequest (reqs : List GridRequest) (id : Nat) : Option GridRequest :=
  reqs.find? fun r => r.requestId == id

def canDecideRoute (tier : CallerTier) (hasDid : Bool) : Bool :=
  tier == .government && hasDid

/-- Update the first matching pending request in-place (mirrors WHERE request_id = ? AND status = 'pending_review'). -/
def updatePending (reqs : List GridRequest) (id : Nat) (newStatus : GridStatus) (t : Nat) :
    List GridRequest × Bool :=
  match reqs with
  | [] => ([], false)
  | r :: rest =>
    if r.requestId == id then
      if r.status == .pendingReview then
        ({ r with status := newStatus, decidedTick := some t } :: rest, true)
      else
        (r :: rest, false)
    else
      let (rest', changed) := updatePending rest id newStatus t
      (r :: rest', changed)

/-- File a new Grid-creation request. Duplicate request_id is refused cleanly with zero audit. -/
def fileRequest (s : ApprovalState) (id : Nat) : ApprovalState × Bool :=
  if hasRequest s.requests id then
    (s, false)
  else
    ({ s with
        requests := { requestId := id, status := .pendingReview, decidedTick := none } :: s.requests,
        auditRequested := s.auditRequested + 1 }, true)

/-- Reviewer-panel decision inside a serialized transaction, with post-commit audit emission. -/
def decideRequest (s : ApprovalState) (tier : CallerTier) (hasDid : Bool) (id : Nat) (d : Decision) :
    ApprovalState × Bool :=
  if !canDecideRoute tier hasDid then
    (s, false)
  else
    match d with
    | .approve =>
      if approvalsInQuarter s.requests s.currentTick ≥ quarterLimit then
        (s, false)
      else
        let (reqs', changed) := updatePending s.requests id .approved s.currentTick
        if changed then
          ({ s with requests := reqs', auditApproved := s.auditApproved + 1 }, true)
        else
          (s, false)
    | .reject =>
      let (reqs', changed) := updatePending s.requests id .rejected s.currentTick
      if changed then
        ({ s with requests := reqs', auditRejected := s.auditRejected + 1 }, true)
      else
        (s, false)

/-- Audit correspondence invariant (P-GRIDAPP-03): 1:1 between committed rows and audit events. -/
def AuditInv (s : ApprovalState) : Prop :=
  s.auditRequested = s.requests.length ∧
  s.auditApproved = countByStatus s.requests .approved ∧
  s.auditRejected = countByStatus s.requests .rejected

private theorem updatePending_length (reqs : List GridRequest) (id : Nat) (st : GridStatus) (t : Nat) :
    (updatePending reqs id st t).1.length = reqs.length := by
  induction reqs with
  | nil => rfl
  | cons r rest ih =>
    simp only [updatePending]
    split
    · split <;> simp
    · simp [ih]

private theorem updatePending_approvals_le (reqs : List GridRequest) (id : Nat) (st : GridStatus) (t : Nat) :
    approvalsInQuarter (updatePending reqs id st t).1 t ≤
      approvalsInQuarter reqs t + (if (updatePending reqs id st t).2 ∧ st = .approved then 1 else 0) := by
  induction reqs with
  | nil => simp [updatePending, approvalsInQuarter]
  | cons r rest ih =>
    simp only [updatePending]
    split
    · split
      · rename_i hId hPend
        have hPendEq : r.status = .pendingReview := eq_of_beq hPend
        cases st with
        | pendingReview =>
          simp [approvalsInQuarter, List.filter, isApprovedInQuarter, hPendEq]
        | rejected =>
          simp [approvalsInQuarter, List.filter, isApprovedInQuarter, hPendEq]
        | approved =>
          simp only [approvalsInQuarter, List.filter, isApprovedInQuarter, hPendEq,
            Bool.false_eq_true, ↓reduceIte, and_self]
          cases inQuarter t t <;> simp
      · simp
    · simp only [approvalsInQuarter, List.filter] at ih ⊢
      cases isApprovedInQuarter t r <;> simp <;> omega

private theorem updatePending_count_approved (reqs : List GridRequest) (id : Nat) (t : Nat) :
    countByStatus (updatePending reqs id .approved t).1 .approved =
      countByStatus reqs .approved + (if (updatePending reqs id .approved t).2 then 1 else 0) := by
  induction reqs with
  | nil => simp [updatePending, countByStatus]
  | cons r rest ih =>
    simp only [updatePending]
    split
    · split
      · rename_i hId hPend
        have hPendEq : r.status = .pendingReview := eq_of_beq hPend
        simp [countByStatus, List.filter, hPendEq]
      · simp
    · simp only [countByStatus, List.filter] at ih ⊢
      cases h : decide (r.status = .approved) <;> simp [h] <;> omega

private theorem updatePending_count_rejected_of_approve (reqs : List GridRequest) (id : Nat) (t : Nat) :
    countByStatus (updatePending reqs id .approved t).1 .rejected =
      countByStatus reqs .rejected := by
  induction reqs with
  | nil => simp [updatePending, countByStatus]
  | cons r rest ih =>
    simp only [updatePending]
    split
    · split
      · rename_i hId hPend
        have hPendEq : r.status = .pendingReview := eq_of_beq hPend
        simp [countByStatus, List.filter, hPendEq]
      · simp
    · simp only [countByStatus, List.filter] at ih ⊢
      cases h : decide (r.status = .rejected) <;> simp [h, ih]

private theorem updatePending_count_rejected (reqs : List GridRequest) (id : Nat) (t : Nat) :
    countByStatus (updatePending reqs id .rejected t).1 .rejected =
      countByStatus reqs .rejected + (if (updatePending reqs id .rejected t).2 then 1 else 0) := by
  induction reqs with
  | nil => simp [updatePending, countByStatus]
  | cons r rest ih =>
    simp only [updatePending]
    split
    · split
      · rename_i hId hPend
        have hPendEq : r.status = .pendingReview := eq_of_beq hPend
        simp [countByStatus, List.filter, hPendEq]
      · simp
    · simp only [countByStatus, List.filter] at ih ⊢
      cases h : decide (r.status = .rejected) <;> simp [h] <;> omega

private theorem updatePending_count_approved_of_reject (reqs : List GridRequest) (id : Nat) (t : Nat) :
    countByStatus (updatePending reqs id .rejected t).1 .approved =
      countByStatus reqs .approved := by
  induction reqs with
  | nil => simp [updatePending, countByStatus]
  | cons r rest ih =>
    simp only [updatePending]
    split
    · split
      · rename_i hId hPend
        have hPendEq : r.status = .pendingReview := eq_of_beq hPend
        simp [countByStatus, List.filter, hPendEq]
      · simp
    · simp only [countByStatus, List.filter] at ih ⊢
      cases h : decide (r.status = .approved) <;> simp [h, ih]

private theorem updatePending_false_when_found_terminal (reqs : List GridRequest) (id : Nat)
    (st : GridStatus) (t : Nat) (r : GridRequest)
    (hFind : findRequest reqs id = some r)
    (hTerm : r.status ≠ .pendingReview) :
    (updatePending reqs id st t).2 = false := by
  induction reqs with
  | nil => simp [findRequest] at hFind
  | cons hd tl ih =>
    simp only [findRequest, List.find?] at hFind
    simp only [updatePending]
    cases hEq : (hd.requestId == id)
    · simp [hEq] at hFind ⊢
      exact ih hFind
    · simp [hEq] at hFind ⊢
      subst hFind
      simp [hTerm]

/-! ### Headline Theorems (P-GRIDAPP-01..03) -/

/-- P-GRIDAPP-01a: An approval attempt is refused whenever approvals in the rolling quarter >= 2. -/
theorem approve_blocked_at_quarter_limit (s : ApprovalState) (tier : CallerTier) (hasDid : Bool) (id : Nat)
    (hLim : approvalsInQuarter s.requests s.currentTick ≥ quarterLimit) :
    decideRequest s tier hasDid id .approve = (s, false) := by
  unfold decideRequest
  cases hGate : canDecideRoute tier hasDid
  · simp
  · simp [hLim]

/-- P-GRIDAPP-01b: Every decision preserves the rolling-quarter approval cap (<= 2). -/
theorem decide_preserves_quarter_cap (s : ApprovalState) (tier : CallerTier) (hasDid : Bool)
    (id : Nat) (d : Decision)
    (hCap : approvalsInQuarter s.requests s.currentTick ≤ quarterLimit) :
    approvalsInQuarter (decideRequest s tier hasDid id d).1.requests
      (decideRequest s tier hasDid id d).1.currentTick ≤ quarterLimit := by
  unfold decideRequest
  cases hGate : canDecideRoute tier hasDid
  · simp [hCap]
  · cases d with
    | approve =>
      simp only [Bool.not_true, Bool.false_eq_true, ↓reduceIte]
      split
      · exact hCap
      · rename_i hLt
        have hBound := updatePending_approvals_le s.requests id .approved s.currentTick
        split
        · rename_i hCh
          dsimp only
          simp only [hCh, and_self, ↓reduceIte] at hBound
          omega
        · exact hCap
    | reject =>
      simp only [Bool.not_true, Bool.false_eq_true, ↓reduceIte]
      have hBound := updatePending_approvals_le s.requests id .rejected s.currentTick
      simp only [reduceCtorEq, and_false, ↓reduceIte, Nat.add_zero] at hBound
      split
      · dsimp only
        omega
      · exact hCap

/-- P-GRIDAPP-02a: Duplicate request_id filing is refused cleanly with zero state or audit mutation. -/
theorem duplicate_request_refused (s : ApprovalState) (id : Nat)
    (hDup : hasRequest s.requests id = true) :
    fileRequest s id = (s, false) := by
  simp [fileRequest, hDup]

/-- P-GRIDAPP-02b: Once a request reaches a terminal status (approved/rejected), any further decision is refused. -/
theorem terminal_decision_immutable (s : ApprovalState) (tier : CallerTier) (hasDid : Bool)
    (id : Nat) (d : Decision) (r : GridRequest)
    (hFind : findRequest s.requests id = some r)
    (hTerm : r.status ≠ .pendingReview) :
    decideRequest s tier hasDid id d = (s, false) := by
  unfold decideRequest
  cases hGate : canDecideRoute tier hasDid
  · simp
  · cases d with
    | approve =>
      simp only [Bool.not_true, Bool.false_eq_true, ↓reduceIte]
      split
      · rfl
      · have hNo := updatePending_false_when_found_terminal s.requests id .approved s.currentTick r hFind hTerm
        simp [hNo]
    | reject =>
      simp only [Bool.not_true, Bool.false_eq_true, ↓reduceIte]
      have hNo := updatePending_false_when_found_terminal s.requests id .rejected s.currentTick r hFind hTerm
      simp [hNo]

/-- P-GRIDAPP-03a: Non-government or unauthenticated callers are refused before any DB or audit mutation. -/
theorem nongov_caller_refused (s : ApprovalState) (tier : CallerTier) (hasDid : Bool)
    (id : Nat) (d : Decision)
    (hNotGov : tier ≠ .government ∨ hasDid = false) :
    decideRequest s tier hasDid id d = (s, false) := by
  have hGate : canDecideRoute tier hasDid = false := by
    unfold canDecideRoute
    rcases hNotGov with hT | hD
    · cases tier <;> simp_all
    · simp [hD]
  simp [decideRequest, hGate]

/-- P-GRIDAPP-03b: Filing a request preserves exact 1:1 audit correspondence. -/
theorem fileRequest_preserves_audit (s : ApprovalState) (id : Nat) (hInv : AuditInv s) :
    AuditInv (fileRequest s id).1 := by
  rcases hInv with ⟨hReq, hApp, hRej⟩
  unfold fileRequest
  split
  · exact ⟨hReq, hApp, hRej⟩
  · refine ⟨?_, ?_, ?_⟩
    · simp [hReq]
    · simp [countByStatus, List.filter, hApp]
    · simp [countByStatus, List.filter, hRej]

/-- P-GRIDAPP-03c: Every decision (approved, rejected, or refused) preserves exact 1:1 audit correspondence. -/
theorem decideRequest_preserves_audit (s : ApprovalState) (tier : CallerTier) (hasDid : Bool)
    (id : Nat) (d : Decision) (hInv : AuditInv s) :
    AuditInv (decideRequest s tier hasDid id d).1 := by
  rcases hInv with ⟨hReq, hApp, hRej⟩
  unfold decideRequest
  cases hGate : canDecideRoute tier hasDid
  · exact ⟨hReq, hApp, hRej⟩
  · cases d with
    | approve =>
      simp only [Bool.not_true, Bool.false_eq_true, ↓reduceIte]
      split
      · exact ⟨hReq, hApp, hRej⟩
      · split
        · rename_i hCh
          refine ⟨?_, ?_, ?_⟩
          · dsimp only
            simp [updatePending_length, hReq]
          · dsimp only
            have hC := updatePending_count_approved s.requests id s.currentTick
            simp [hCh] at hC
            omega
          · dsimp only
            have hR := updatePending_count_rejected_of_approve s.requests id s.currentTick
            omega
        · exact ⟨hReq, hApp, hRej⟩
    | reject =>
      simp only [Bool.not_true, Bool.false_eq_true, ↓reduceIte]
      split
      · rename_i hCh
        refine ⟨?_, ?_, ?_⟩
        · dsimp only
          simp [updatePending_length, hReq]
        · dsimp only
          have hA := updatePending_count_approved_of_reject s.requests id s.currentTick
          omega
        · dsimp only
          have hC := updatePending_count_rejected s.requests id s.currentTick
          simp [hCh] at hC
          omega
      · exact ⟨hReq, hApp, hRej⟩

#print axioms approve_blocked_at_quarter_limit
#print axioms decide_preserves_quarter_cap
#print axioms duplicate_request_refused
#print axioms terminal_decision_immutable
#print axioms nongov_caller_refused
#print axioms fileRequest_preserves_audit
#print axioms decideRequest_preserves_audit

end GridApproval
