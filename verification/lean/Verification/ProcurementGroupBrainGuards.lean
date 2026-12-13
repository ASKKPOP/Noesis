/-
  P-PROCBID-01, P-GROUP-01, P-BRAINQUOTA-01 — Correctness & security guards:
    1. ProcurementStore.placeBid (`grid/src/economy/procurement-store.ts`):
       Rejects late bids when `currentTick > deadlineTick` (`notice_expired`).
    2. GroupStore.completeProject & listProjects (`grid/src/economy/group-store.ts`):
       Enforces `grid_name` scoping and single `active -> completed` transition
       (terminal `completed` state is immutable).
    3. claimBrainWithinQuota (`grid/src/operator/data/operator-brain-store.ts`):
       Transactional quota check + claim preserves `activeCount <= maxQuota`
       under arbitrary sequences of concurrent steps.
-/
namespace ProcurementGroupBrainGuards

-- ── 1. Procurement bid deadline guard (P-PROCBID-01) ────────────────────────

inductive NoticeStatus where
  | open
  | awarded
  | cancelled
  deriving DecidableEq, Repr

inductive BidDecision where
  | accepted
  | noticeNotOpen
  | buildJobUseTake
  | noticeExpired
  deriving DecidableEq, Repr

structure BidCheckInput where
  status : NoticeStatus
  hasParcel : Bool
  deadlineTick : Option Nat
  currentTick : Nat
  deriving DecidableEq, Repr

/-- Pure model of the guard in `ProcurementStore.placeBid`. -/
def checkPlaceBid (inp : BidCheckInput) : BidDecision :=
  if inp.status ≠ .open then .noticeNotOpen
  else if inp.hasParcel then .buildJobUseTake
  else match inp.deadlineTick with
    | some d => if inp.currentTick > d then .noticeExpired else .accepted
    | none => .accepted

/-- P-PROCBID-01: Any bid on an open non-build-job notice with `currentTick > d` is rejected as `noticeExpired`. -/
theorem late_bid_always_rejected (inp : BidCheckInput) (d : Nat)
    (hOpen : inp.status = .open)
    (hNoParcel : inp.hasParcel = false)
    (hDeadline : inp.deadlineTick = some d)
    (hLate : inp.currentTick > d) :
    checkPlaceBid inp = .noticeExpired := by
  simp [checkPlaceBid, hOpen, hNoParcel, hDeadline, hLate]

/-- P-PROCBID-01: No bid with `currentTick > d` is ever accepted (regardless of notice status or parcel). -/
theorem late_bid_never_accepted (inp : BidCheckInput) (d : Nat)
    (hDeadline : inp.deadlineTick = some d)
    (hLate : inp.currentTick > d) :
    checkPlaceBid inp ≠ .accepted := by
  unfold checkPlaceBid
  split
  · decide
  · split
    · decide
    · rw [hDeadline]
      simp [hLate]

/-- P-PROCBID-01: An open non-build-job notice accepts bids at or before `deadlineTick`. -/
theorem timely_bid_accepted (inp : BidCheckInput) (d : Nat)
    (hOpen : inp.status = .open)
    (hNoParcel : inp.hasParcel = false)
    (hDeadline : inp.deadlineTick = some d)
    (hTimely : inp.currentTick ≤ d) :
    checkPlaceBid inp = .accepted := by
  have hNotLate : ¬(inp.currentTick > d) := Nat.not_lt.mpr hTimely
  simp [checkPlaceBid, hOpen, hNoParcel, hDeadline, hNotLate]

-- ── 2. Group project cross-grid & single-completion guard (P-GROUP-01) ──────

inductive ProjectStatus where
  | active
  | completed
  | abandoned
  deriving DecidableEq, Repr

structure GroupProject where
  gridName : String
  groupId : String
  status : ProjectStatus
  blueprintHash : Option String
  completedTick : Option Nat
  deriving DecidableEq, Repr

/-- Pure model of `GroupStore.listProjects` grid-scoped filter. -/
def listProjectsForGrid (gridName groupId : String) (rows : List GroupProject) : List GroupProject :=
  rows.filter (fun r => r.groupId == groupId && r.gridName == gridName)

/-- P-GROUP-01: `listProjectsForGrid` never leaks a project from another grid. -/
theorem listProjects_no_cross_grid_leak (gridName groupId : String) (rows : List GroupProject) (p : GroupProject)
    (hMem : p ∈ listProjectsForGrid gridName groupId rows) :
    p.gridName = gridName ∧ p.groupId = groupId := by
  simp [listProjectsForGrid, List.mem_filter] at hMem
  exact ⟨hMem.2.2, hMem.2.1⟩

/-- Pure model of `GroupStore.completeProject` on a single project row. -/
def completeProjectRow (callerGrid callerGroup hash : String) (tick : Nat) (p : GroupProject) :
    Bool × GroupProject :=
  if p.gridName == callerGrid && p.groupId == callerGroup && p.status == .active then
    (true, { p with status := .completed, blueprintHash := some hash, completedTick := some tick })
  else
    (false, p)

/-- P-GROUP-01: Cross-grid `completeProject` is always rejected and leaves the row unchanged. -/
theorem completeProject_cross_grid_rejected (callerGrid callerGroup hash : String) (tick : Nat) (p : GroupProject)
    (hDiffGrid : p.gridName ≠ callerGrid) :
    completeProjectRow callerGrid callerGroup hash tick p = (false, p) := by
  unfold completeProjectRow
  have hBeq : (p.gridName == callerGrid) = false := beq_false_of_ne hDiffGrid
  simp [hBeq]

/-- P-GROUP-01: Non-active (`completed` or `abandoned`) `completeProject` is rejected and leaves the row immutable. -/
theorem completeProject_non_active_immutable (callerGrid callerGroup hash : String) (tick : Nat) (p : GroupProject)
    (hNotActive : p.status ≠ .active) :
    completeProjectRow callerGrid callerGroup hash tick p = (false, p) := by
  unfold completeProjectRow
  have hBeq : (p.status == .active) = false := beq_false_of_ne hNotActive
  simp [hBeq]

/-- P-GROUP-01: Once a project is completed, any subsequent `completeProject` fails and preserves its hash and tick. -/
theorem completed_project_terminal_immutable (callerGrid callerGroup hash : String) (tick : Nat) (p : GroupProject)
    (hDone : p.status = .completed) :
    completeProjectRow callerGrid callerGroup hash tick p = (false, p) := by
  exact completeProject_non_active_immutable callerGrid callerGroup hash tick p (by rw [hDone]; decide)

-- ── 3. Transactional operator brain quota guard (P-BRAINQUOTA-01) ───────────

structure QuotaState where
  activeCount : Nat
  maxQuota : Nat
  deriving DecidableEq, Repr

inductive QuotaStep where
  | claimUnclaimed
  | claimAlreadyOwned
  | releaseOne
  deriving DecidableEq, Repr

/-- Serialized transactional step under `FOR UPDATE` in `claimBrainWithinQuota`. -/
def stepQuota (s : QuotaState) (op : QuotaStep) : Bool × QuotaState :=
  match op with
  | .claimUnclaimed =>
    if s.activeCount < s.maxQuota then
      (true, { s with activeCount := s.activeCount + 1 })
    else
      (false, s)
  | .claimAlreadyOwned =>
    (false, s)
  | .releaseOne =>
    (true, { s with activeCount := s.activeCount - 1 })

/-- P-BRAINQUOTA-01: A single transactional step preserves `activeCount ≤ maxQuota`. -/
theorem stepQuota_preserves_cap (s : QuotaState) (op : QuotaStep)
    (hInv : s.activeCount ≤ s.maxQuota) :
    (stepQuota s op).2.activeCount ≤ (stepQuota s op).2.maxQuota := by
  cases op with
  | claimUnclaimed =>
    simp only [stepQuota]
    split
    · rename_i hLt
      exact Nat.succ_le_of_lt hLt
    · exact hInv
  | claimAlreadyOwned =>
    exact hInv
  | releaseOne =>
    exact Nat.le_trans (Nat.sub_le s.activeCount 1) hInv

/-- Execute an arbitrary trace of serialized concurrent quota steps. -/
def runQuotaTrace : QuotaState → List QuotaStep → QuotaState
  | s, [] => s
  | s, op :: rest => runQuotaTrace (stepQuota s op).2 rest

/-- P-BRAINQUOTA-01: Under any arbitrary sequence of concurrent claim/release steps,
    `activeCount ≤ maxQuota` is inductively preserved. -/
theorem quota_trace_never_exceeds_cap (trace : List QuotaStep) (s : QuotaState)
    (hInv : s.activeCount ≤ s.maxQuota) :
    (runQuotaTrace s trace).activeCount ≤ (runQuotaTrace s trace).maxQuota := by
  induction trace generalizing s with
  | nil => exact hInv
  | cons op rest ih =>
    exact ih (stepQuota s op).2 (stepQuota_preserves_cap s op hInv)

end ProcurementGroupBrainGuards

#print axioms ProcurementGroupBrainGuards.late_bid_always_rejected
#print axioms ProcurementGroupBrainGuards.late_bid_never_accepted
#print axioms ProcurementGroupBrainGuards.timely_bid_accepted
#print axioms ProcurementGroupBrainGuards.listProjects_no_cross_grid_leak
#print axioms ProcurementGroupBrainGuards.completeProject_cross_grid_rejected
#print axioms ProcurementGroupBrainGuards.completeProject_non_active_immutable
#print axioms ProcurementGroupBrainGuards.completed_project_terminal_immutable
#print axioms ProcurementGroupBrainGuards.stepQuota_preserves_cap
#print axioms ProcurementGroupBrainGuards.quota_trace_never_exceeds_cap
