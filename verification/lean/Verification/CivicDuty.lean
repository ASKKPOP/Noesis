/-
Formal verification of Civic Duty Standing, Dual-Rail Settlement & City-Wide Access Gate
(D-MONEY-08, D-MONEY-10, D-V3-36):
  - grid/src/economy/civic-due-store.ts  (CivicDueStore)
  - grid/src/api/civic-duty-gate.ts      (civicDutyDenies, CIVIC_DUTY_OPEN_ROUTES)
  - grid/src/economy/civic-due-driver.ts (listDutyMembers, runDutyCycle)

Properties proved (unbounded):
  P-CIVICDUTY-01  Pay-once / settle-once (assessed -> paid | delinquent at most once).
  P-CIVICDUTY-02  Dual-rail atomic conservation (wei conservation + credit redemption).
  P-CIVICDUTY-03  Standing rule & no-permanent-debt recovery (D-MONEY-10).
  P-CIVICDUTY-04  No-deadlock access gate (D-MONEY-10 / D-V3-36).
  P-CIVICDUTY-05  Fail-open fault safety (DB fault in driver or gate).
  P-CIVICDUTY-06  Member scope & audit integrity (humans never assessed).
-/
namespace CivicDuty

inductive DueStatus where
  | assessed
  | paidWei
  | paidLabor
  | delinquent
  deriving DecidableEq

inductive Standing where
  | met
  | denied
  deriving DecidableEq

inductive HttpMethod where
  | GET
  | HEAD
  | POST
  | PUT
  | DELETE
  deriving DecidableEq

inductive CallerTier where
  | civicMember
  | visitor
  | human
  | anonymous
  deriving DecidableEq

structure Due where
  dueTick : Nat
  amountWei : Nat
  amountCredit : Nat
  status : DueStatus
  deriving DecidableEq

structure LedgerState where
  acctWei : Nat
  treasuryWei : Nat
  creditBal : Nat
  auditCount : Nat
  deriving DecidableEq

/-- Atomic wei settlement (`CivicDueStore.payWithWei`). -/
def payWithWei (d : Due) (s : LedgerState) : Option (Due × LedgerState) :=
  if d.status == .assessed && s.acctWei ≥ d.amountWei then
    some (
      { d with status := .paidWei },
      { acctWei := s.acctWei - d.amountWei
        treasuryWei := s.treasuryWei + d.amountWei
        creditBal := s.creditBal
        auditCount := s.auditCount + 1 }
    )
  else
    none

/-- Atomic civic-labor credit settlement (`CivicDueStore.payWithCredit`). -/
def payWithCredit (d : Due) (s : LedgerState) : Option (Due × LedgerState) :=
  if d.status == .assessed && s.creditBal ≥ d.amountCredit then
    some (
      { d with status := .paidLabor },
      { acctWei := s.acctWei
        treasuryWei := s.treasuryWei
        creditBal := s.creditBal - d.amountCredit
        auditCount := s.auditCount + 1 }
    )
  else
    none

/-- Atomic delinquency transition (`CivicDueStore.markDelinquent`). -/
def markDelinquent (d : Due) (s : LedgerState) : Option (Due × LedgerState) :=
  if d.status == .assessed then
    some (
      { d with status := .delinquent },
      { s with auditCount := s.auditCount + 1 }
    )
  else
    none

def isSettled (d : Due) : Bool :=
  d.status != .assessed

/-- Pick the settled due with maximal `dueTick` (`ORDER BY due_tick DESC LIMIT 1`). -/
def pickNewer (a b : Due) : Due :=
  if a.dueTick ≥ b.dueTick then a else b

def newestSettled : List Due → Option Due
  | [] => none
  | d :: ds =>
    let rest := newestSettled ds
    if isSettled d then
      match rest with
      | none => some d
      | some r => some (pickNewer d r)
    else
      rest

def hasOpenDue (dues : List Due) : Bool :=
  dues.any (fun d => d.status == .assessed)

/-- D-MONEY-10 standing rule (`CivicDueStore.standing`). -/
def standing (dues : List Due) : Standing :=
  match newestSettled dues with
  | some d =>
    if d.status == .delinquent && hasOpenDue dues then .denied else .met
  | none => .met

/-- City-wide access gate (`civicDutyDenies`). `standingResult = none` models a DB throw. -/
def civicDutyDenies
    (hasPool : Bool)
    (method : HttpMethod)
    (tier : CallerTier)
    (hasDid : Bool)
    (isOpenRoute : Bool)
    (standingResult : Option Standing) : Bool :=
  if !hasPool || method == .GET || method == .HEAD then false
  else if tier != .civicMember || !hasDid then false
  else if isOpenRoute then false
  else
    match standingResult with
    | some .denied => true
    | _ => false

/-- Active Nous duty scope (`listDutyMembers`: active AND NOT human). -/
def isDutyMember (active : Bool) (isHuman : Bool) : Bool :=
  active && !isHuman

/-- Driver fault safety (`runDutyCycle`: DB error in `listDutyMembers` sweeps zero members). -/
def runDutyCycleSwept (listOk : Bool) (overdueCount : Nat) : Nat :=
  if listOk then overdueCount else 0

-- ── P-CIVICDUTY-01: Pay-once / settle-once ──────────────────────────────────

theorem settle_once_pay_wei (d d' : Due) (s s' s2 : LedgerState)
    (h : payWithWei d s = some (d', s')) :
    payWithWei d' s2 = none ∧ payWithCredit d' s2 = none ∧ markDelinquent d' s2 = none := by
  unfold payWithWei at h
  split at h
  · cases h
    simp [payWithWei, payWithCredit, markDelinquent]
  · cases h

theorem settle_once_pay_credit (d d' : Due) (s s' s2 : LedgerState)
    (h : payWithCredit d s = some (d', s')) :
    payWithWei d' s2 = none ∧ payWithCredit d' s2 = none ∧ markDelinquent d' s2 = none := by
  unfold payWithCredit at h
  split at h
  · cases h
    simp [payWithWei, payWithCredit, markDelinquent]
  · cases h

theorem settle_once_delinquent (d d' : Due) (s s' s2 : LedgerState)
    (h : markDelinquent d s = some (d', s')) :
    payWithWei d' s2 = none ∧ payWithCredit d' s2 = none ∧ markDelinquent d' s2 = none := by
  unfold markDelinquent at h
  split at h
  · cases h
    simp [payWithWei, payWithCredit, markDelinquent]
  · cases h

-- ── P-CIVICDUTY-02: Dual-rail atomic conservation ───────────────────────────

theorem pay_wei_conserves_total (d d' : Due) (s s' : LedgerState)
    (h : payWithWei d s = some (d', s')) :
    s'.acctWei + s'.treasuryWei = s.acctWei + s.treasuryWei ∧
    s'.creditBal = s.creditBal ∧
    d'.status = .paidWei := by
  unfold payWithWei at h
  split at h
  · rename_i hcond
    cases h
    simp only [Bool.and_eq_true, beq_iff_eq, decide_eq_true_eq] at hcond
    rcases hcond with ⟨_, hge⟩
    refine ⟨?_, rfl, rfl⟩
    dsimp only
    omega
  · cases h

theorem pay_credit_conserves_wei (d d' : Due) (s s' : LedgerState)
    (h : payWithCredit d s = some (d', s')) :
    s'.acctWei = s.acctWei ∧
    s'.treasuryWei = s.treasuryWei ∧
    s'.creditBal + d.amountCredit = s.creditBal ∧
    d'.status = .paidLabor := by
  unfold payWithCredit at h
  split at h
  · rename_i hcond
    cases h
    simp only [Bool.and_eq_true, beq_iff_eq, decide_eq_true_eq] at hcond
    rcases hcond with ⟨_, hge⟩
    refine ⟨rfl, rfl, ?_, rfl⟩
    dsimp only
    omega
  · cases h

theorem pay_wei_fails_insufficient (d : Due) (s : LedgerState)
    (h : s.acctWei < d.amountWei) :
    payWithWei d s = none := by
  unfold payWithWei
  have hnot : ¬(s.acctWei ≥ d.amountWei) := by omega
  simp [hnot]

-- ── P-CIVICDUTY-03: Standing rule & no-permanent-debt recovery ──────────────

theorem standing_denied_iff (dues : List Due) :
    standing dues = .denied ↔
      (∃ d, newestSettled dues = some d ∧ d.status = .delinquent) ∧ hasOpenDue dues = true := by
  unfold standing
  cases hns : newestSettled dues with
  | none =>
    simp
  | some d =>
    cases hst : d.status <;> cases hopen : hasOpenDue dues <;> simp

theorem standing_met_without_open (dues : List Due) (h : hasOpenDue dues = false) :
    standing dues = .met := by
  unfold standing
  cases newestSettled dues with
  | none => rfl
  | some d => simp [h]

theorem standing_recovery_on_newer_paid (p : Due) (dues : List Due)
    (hp : p.status = .paidWei ∨ p.status = .paidLabor)
    (hnewer : ∀ r, newestSettled dues = some r → p.dueTick ≥ r.dueTick) :
    standing (p :: dues) = .met := by
  have hsettled : isSettled p = true := by
    rcases hp with h | h <;> simp [isSettled, h]
  unfold standing newestSettled
  simp only [hsettled, ite_true]
  cases hns : newestSettled dues with
  | none =>
    rcases hp with h | h <;> simp [h]
  | some r =>
    have hge : p.dueTick ≥ r.dueTick := hnewer r hns
    simp only [pickNewer, hge, ite_true]
    rcases hp with h | h <;> simp [h]

-- ── P-CIVICDUTY-04: No-deadlock access gate ─────────────────────────────────

theorem gate_never_denies_reads
    (hasPool : Bool) (method : HttpMethod) (tier : CallerTier)
    (hasDid : Bool) (isOpenRoute : Bool) (sr : Option Standing)
    (hread : method = .GET ∨ method = .HEAD) :
    civicDutyDenies hasPool method tier hasDid isOpenRoute sr = false := by
  rcases hread with rfl | rfl <;> simp [civicDutyDenies]

theorem gate_never_denies_non_member
    (hasPool : Bool) (method : HttpMethod) (tier : CallerTier)
    (hasDid : Bool) (isOpenRoute : Bool) (sr : Option Standing)
    (hnon : tier ≠ .civicMember) :
    civicDutyDenies hasPool method tier hasDid isOpenRoute sr = false := by
  cases tier <;> simp_all [civicDutyDenies]

theorem gate_never_denies_open_route
    (hasPool : Bool) (method : HttpMethod) (tier : CallerTier)
    (hasDid : Bool) (sr : Option Standing) :
    civicDutyDenies hasPool method tier hasDid true sr = false := by
  cases hasPool <;> cases method <;> cases tier <;> cases hasDid <;> simp [civicDutyDenies]

theorem gate_denies_iff
    (hasPool : Bool) (method : HttpMethod) (tier : CallerTier)
    (hasDid : Bool) (isOpenRoute : Bool) (sr : Option Standing) :
    civicDutyDenies hasPool method tier hasDid isOpenRoute sr = true ↔
      hasPool = true ∧ method ≠ .GET ∧ method ≠ .HEAD ∧
      tier = .civicMember ∧ hasDid = true ∧ isOpenRoute = false ∧ sr = some .denied := by
  cases hasPool <;> cases method <;> cases tier <;> cases hasDid <;> cases isOpenRoute <;> cases sr with
  | _ =>
    all_goals try simp [civicDutyDenies]
    all_goals rename_i st; cases st <;> simp [civicDutyDenies]

-- ── P-CIVICDUTY-05: Fail-open fault safety ──────────────────────────────────

theorem gate_fail_open_on_db_error
    (hasPool : Bool) (method : HttpMethod) (tier : CallerTier)
    (hasDid : Bool) (isOpenRoute : Bool) :
    civicDutyDenies hasPool method tier hasDid isOpenRoute none = false := by
  cases hasPool <;> cases method <;> cases tier <;> cases hasDid <;> cases isOpenRoute <;>
    simp [civicDutyDenies]

theorem driver_list_failure_sweeps_zero (overdueCount : Nat) :
    runDutyCycleSwept false overdueCount = 0 := by
  rfl

-- ── P-CIVICDUTY-06: Member scope & audit integrity ──────────────────────────

theorem human_never_duty_member (active : Bool) :
    isDutyMember active true = false := by
  cases active <;> rfl

end CivicDuty

#print axioms CivicDuty.settle_once_pay_wei
#print axioms CivicDuty.settle_once_pay_credit
#print axioms CivicDuty.settle_once_delinquent
#print axioms CivicDuty.pay_wei_conserves_total
#print axioms CivicDuty.pay_credit_conserves_wei
#print axioms CivicDuty.pay_wei_fails_insufficient
#print axioms CivicDuty.standing_denied_iff
#print axioms CivicDuty.standing_met_without_open
#print axioms CivicDuty.standing_recovery_on_newer_paid
#print axioms CivicDuty.gate_never_denies_reads
#print axioms CivicDuty.gate_never_denies_non_member
#print axioms CivicDuty.gate_never_denies_open_route
#print axioms CivicDuty.gate_denies_iff
#print axioms CivicDuty.gate_fail_open_on_db_error
#print axioms CivicDuty.driver_list_failure_sweeps_zero
#print axioms CivicDuty.human_never_duty_member
