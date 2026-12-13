/-!
  Community membership/dissolution guards (P-COMM-01..03) and
  Library curator term-expiry / payroll guards (P-LIB-CURATOR-01..02).

  Code under verification:
    - grid/src/community/community-store.ts
    - grid/src/api/routes/community.ts
    - grid/src/library/library-store.ts
    - grid/src/api/routes/library.ts
-/

namespace Verification.CommunityLibraryGuards

-- ── Community Guards (P-COMM-01..03) ─────────────────────────────────────────

inductive CommStatus where
  | active
  | dissolved
  deriving DecidableEq, Repr

inductive MemberStatus where
  | none
  | pending
  | active
  deriving DecidableEq, Repr

inductive JoinResult where
  | joined
  | pending
  | alreadyMember
  | communityDissolved
  deriving DecidableEq, Repr

inductive WriteResult where
  | accepted
  | notMember
  | communityDissolved
  deriving DecidableEq, Repr

/-- Models `ON DUPLICATE KEY UPDATE status = CASE WHEN status = 'active' THEN 'active' ELSE VALUES(status) END`. -/
def upsertMemberStatus (existing : MemberStatus) (incoming : MemberStatus) : MemberStatus :=
  match existing with
  | .active => .active
  | _ => incoming

/-- Models `POST /api/v1/community/:communityId/join` guard before charging `bios_fee` or calling `addMember`. -/
def joinGuard (comm : CommStatus) (existing : MemberStatus) (approvalRequired : Bool) :
    JoinResult × Bool × MemberStatus :=
  match comm with
  | .dissolved => (.communityDissolved, false, existing)
  | .active =>
    match existing with
    | .active => (.alreadyMember, false, .active)
    | _ =>
      if approvalRequired then
        (.pending, false, upsertMemberStatus existing .pending)
      else
        (.joined, true, upsertMemberStatus existing .active)

/-- Models `POST /api/v1/community/:communityId/post` and `POST .../decision` guards. -/
def communityWriteGuard (comm : CommStatus) (member : MemberStatus) : WriteResult :=
  match comm with
  | .dissolved => .communityDissolved
  | .active =>
    match member with
    | .active => .accepted
    | _ => .notMember

structure DissolveState where
  status : CommStatus
  audits : Nat
  deriving DecidableEq, Repr

/-- Models atomic `UPDATE communities SET status = 'dissolved' WHERE ... AND status = 'active'`,
    emitting `community.dissolved` iff `affectedRows === 1`. -/
def dissolveStep (s : DissolveState) : Bool × DissolveState :=
  match s.status with
  | .active => (true, { status := .dissolved, audits := s.audits + 1 })
  | .dissolved => (false, s)

-- P-COMM-01: Active member is NEVER downgraded to pending by upsert.
theorem active_member_never_downgraded (incoming : MemberStatus) :
    upsertMemberStatus .active incoming = .active := by
  rfl

-- P-COMM-01: Re-joining an active community as an active member returns 409 already_member,
-- charges no bios_fee (second component = false), and preserves active status.
theorem active_rejoin_no_charge_no_downgrade (approvalRequired : Bool) :
    joinGuard .active .active approvalRequired = (.alreadyMember, false, .active) := by
  rfl

-- P-COMM-02: Dissolved communities reject joins (no fee charged, no status change).
theorem dissolved_community_rejects_join (existing : MemberStatus) (approvalRequired : Bool) :
    joinGuard .dissolved existing approvalRequired = (.communityDissolved, false, existing) := by
  rfl

-- P-COMM-02: Dissolved communities reject posts and subgovernance decisions.
theorem dissolved_community_rejects_writes (member : MemberStatus) :
    communityWriteGuard .dissolved member = .communityDissolved := by
  rfl

-- P-COMM-03: Concurrent/repeat dissolve emits at most one audit event.
theorem dissolve_first_emits_once :
    dissolveStep { status := .active, audits := 0 } = (true, { status := .dissolved, audits := 1 }) := by
  rfl

theorem dissolve_second_is_noop (n : Nat) :
    dissolveStep { status := .dissolved, audits := n } = (false, { status := .dissolved, audits := n }) := by
  rfl

theorem dissolve_preserves_at_most_one (s : DissolveState)
    (hInv : (s.status = .active ∧ s.audits = 0) ∨ (s.status = .dissolved ∧ s.audits = 1)) :
    let next := (dissolveStep s).2
    next.audits ≤ 1 ∧
      ((next.status = .active ∧ next.audits = 0) ∨ (next.status = .dissolved ∧ next.audits = 1)) := by
  rcases hInv with ⟨hAct, hZero⟩ | ⟨hDis, hOne⟩
  · simp [dissolveStep, hAct, hZero]
  · simp [dissolveStep, hDis, hOne]

-- ── Library Curator Guards (P-LIB-CURATOR-01..02) ───────────────────────────

inductive CuratorRowStatus where
  | active
  | expired
  deriving DecidableEq, Repr

structure CuratorRecord where
  did : Nat
  termEndTick : Nat
  status : CuratorRowStatus
  frozen : Bool
  deriving DecidableEq, Repr

/-- Models `LibraryStore.isActiveCurator(grid, did, tick)`:
    `status = 'active' AND term_end_tick > tick`. -/
def isActiveCurator (c : CuratorRecord) (tick : Nat) : Bool :=
  (c.status == .active) && (tick < c.termEndTick)

/-- Models `LibraryStore.listCurators(grid, tick)`:
    `WHERE grid_name = ? AND status = 'active' AND term_end_tick > ?`. -/
def listCurators (rows : List CuratorRecord) (tick : Nat) : List CuratorRecord :=
  rows.filter (fun c => isActiveCurator c tick)

inductive PayrollResult where
  | noCurators
  | recipientNotFound
  | paid (recipients : List CuratorRecord)
  deriving DecidableEq, Repr

/-- Models `POST /api/v1/library/curators/pay` eligibility & frozen check. -/
def runCuratorPayroll (rows : List CuratorRecord) (tick : Nat) : PayrollResult :=
  let listed := listCurators rows tick
  if listed.isEmpty then
    .noCurators
  else if listed.any (fun c => c.frozen) then
    .recipientNotFound
  else
    .paid listed

-- P-LIB-CURATOR-01: listCurators matches isActiveCurator exactly.
theorem listCurators_matches_isActiveCurator (rows : List CuratorRecord) (tick : Nat) (c : CuratorRecord) :
    c ∈ listCurators rows tick ↔ c ∈ rows ∧ isActiveCurator c tick = true := by
  simp [listCurators]

-- P-LIB-CURATOR-01: An expired curator (tick >= termEndTick) is NEVER in listCurators.
theorem expired_curator_excluded_from_list (rows : List CuratorRecord) (tick : Nat) (c : CuratorRecord)
    (hExp : c.termEndTick ≤ tick) :
    c ∉ listCurators rows tick := by
  intro hMem
  rw [listCurators_matches_isActiveCurator] at hMem
  have hAct := hMem.2
  simp [isActiveCurator] at hAct
  exact Nat.not_lt.mpr hExp hAct.2

-- P-LIB-CURATOR-01: Every curator paid by payroll has termEndTick > tick and status = active.
theorem paid_curators_are_active_and_unexpired (rows : List CuratorRecord) (tick : Nat)
    (recipients : List CuratorRecord)
    (hPaid : runCuratorPayroll rows tick = .paid recipients)
    (c : CuratorRecord) (hIn : c ∈ recipients) :
    c.status = .active ∧ tick < c.termEndTick ∧ c.frozen = false := by
  unfold runCuratorPayroll at hPaid
  dsimp only at hPaid
  split at hPaid
  · cases hPaid
  · split at hPaid
    · cases hPaid
    · rename_i hNotEmpty hNotFrozen
      cases hPaid
      have hMem := (listCurators_matches_isActiveCurator rows tick c).mp hIn
      have hAct := hMem.2
      simp [isActiveCurator] at hAct
      have hNotF : c.frozen = false := by
        cases hf : c.frozen
        · rfl
        · exfalso
          apply hNotFrozen
          exact List.any_eq_true.mpr ⟨c, hIn, hf⟩
      exact ⟨hAct.1, hAct.2, hNotF⟩

-- P-LIB-CURATOR-02: Adding a frozen/revoked expired curator to the table does NOT change
-- listCurators or block payroll for active curators.
theorem expired_curator_cons_unchanged (exp : CuratorRecord) (rest : List CuratorRecord) (tick : Nat)
    (hExp : exp.termEndTick ≤ tick) :
    listCurators (exp :: rest) tick = listCurators rest tick := by
  have hFalse : isActiveCurator exp tick = false := by
    simp [isActiveCurator, Nat.not_lt.mpr hExp]
  simp [listCurators, hFalse]

theorem expired_frozen_curator_never_blocks_payroll
    (exp : CuratorRecord) (rest : List CuratorRecord) (tick : Nat)
    (hExp : exp.termEndTick ≤ tick) :
    runCuratorPayroll (exp :: rest) tick = runCuratorPayroll rest tick := by
  simp [runCuratorPayroll, expired_curator_cons_unchanged exp rest tick hExp]

#print axioms active_member_never_downgraded
#print axioms active_rejoin_no_charge_no_downgrade
#print axioms dissolved_community_rejects_join
#print axioms dissolved_community_rejects_writes
#print axioms dissolve_preserves_at_most_one
#print axioms listCurators_matches_isActiveCurator
#print axioms expired_curator_excluded_from_list
#print axioms paid_curators_are_active_and_unexpired
#print axioms expired_frozen_curator_never_blocks_payroll

end Verification.CommunityLibraryGuards
