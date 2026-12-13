/-
Phase 37b Type B Naturalization Ceremonies & Anti-Sybil Sponsorship Bond Lifecycle
(D-V3-25, D-V3-28, D-V3-33).

  grid/src/typeb/type-b-registry-store.ts
  grid/src/typeb/registry-types.ts
  grid/src/api/routes/registry-type-b.ts

Properties proved over unbounded Nat:
  P-TYPEBREG-01  Deliberate latency (CHARTER_REVIEW_TICKS = 20,160;
                 SPONSOR_COMMENT_TICKS = 20,160; REFUND_ELIGIBLE_TICKS = 1,051,200).
                 Earlier attempts return tooEarly and mutate nothing.
  P-TYPEBREG-02  Quarterly charter rate limit (CHARTER_QUARTER_LIMIT = 5 within
                 CHARTER_QUARTER_TICKS = 259,200).
  P-TYPEBREG-03  Nonlinear anti-sybil bond floor (D-V3-25):
                 requiredBond(n) = 1000 * (n + 1)^2, strictly increasing, >= 1000.
  P-TYPEBREG-04  At-most-once, mutually exclusive bond disposition (refundBond vs
                 slashBond): success zeroes bondAmount so no double-refund,
                 double-slash, refund-after-slash, or slash-after-refund can succeed.
  P-TYPEBREG-05  Ceremony isolation (alpha vs beta) and v3.0 Polis-gamma 403
                 forbidden_in_v3.0 hard gate (D-V3-28).
  P-TYPEBREG-06  Audit emission iff state transition commits, with SHA-256 hashed
                 DIDs only (no plaintext DID leakage).
-/

namespace TypeBRegistry

def charterReviewTicks : Nat := 20160
def charterQuarterTicks : Nat := 259200
def charterQuarterLimit : Nat := 5
def sponsorCommentTicks : Nat := 20160
def sponsorBondBase : Nat := 1000
def refundEligibleTicks : Nat := 1051200

/-- D-V3-25 nonlinear anti-sybil bond floor: 1000 * (activeTypeBCount + 1)^2. -/
def requiredBond (activeTypeBCount : Nat) : Nat :=
  let n := activeTypeBCount + 1
  sponsorBondBase * n * n

inductive Ceremony where
  | alpha
  | beta
  deriving DecidableEq

inductive Status where
  | pendingReview
  | commentWindow
  | issued
  deriving DecidableEq

inductive RejectReason where
  | notFound
  | tooEarly
  | badState
  | minimumsUnmet
  deriving DecidableEq

inductive AuditEvent where
  | none
  | typeBChartered
  | sponsorshipBondPosted
  | typeBSponsored
  | sponsorshipBondRefunded
  | sponsorshipBondSlashed
  deriving DecidableEq

structure RequestRow where
  ceremony : Ceremony
  status : Status
  filedTick : Nat
  eligibleTick : Nat
  bondAmount : Nat
  deriving DecidableEq

structure TransitionOutcome where
  ok : Bool
  reason : Option RejectReason
  nextRow : RequestRow
  audit : AuditEvent
  payloadHasPlaintextDid : Bool
  deriving DecidableEq

/-- P-TYPEBREG-02: quarterly charter cap check. -/
def canFileCharter (alphaThisQuarter : Nat) : Bool :=
  decide (alphaThisQuarter < charterQuarterLimit)

/-- Polis-alpha: fileCharter creates a pendingReview row with eligibleTick = tick + 20160 and no audit event. -/
def fileCharter (alphaThisQuarter tick : Nat) : Option RequestRow :=
  if alphaThisQuarter >= charterQuarterLimit then
    Option.none
  else
    Option.some {
      ceremony := .alpha
      status := .pendingReview
      filedTick := tick
      eligibleTick := tick + charterReviewTicks
      bondAmount := 0
    }

/-- Polis-alpha: approveCharter enforces ceremony = alpha, status = pendingReview, tick >= eligibleTick. -/
def approveCharter (r : RequestRow) (tick : Nat) : TransitionOutcome :=
  if r.ceremony != .alpha then
    { ok := false, reason := .some .notFound, nextRow := r, audit := .none, payloadHasPlaintextDid := false }
  else if r.status != .pendingReview then
    { ok := false, reason := .some .badState, nextRow := r, audit := .none, payloadHasPlaintextDid := false }
  else if tick < r.eligibleTick then
    { ok := false, reason := .some .tooEarly, nextRow := r, audit := .none, payloadHasPlaintextDid := false }
  else
    { ok := true, reason := .none, nextRow := { r with status := .issued }, audit := .typeBChartered, payloadHasPlaintextDid := false }

/-- Polis-beta: postSponsorBond enforces bondAmount >= requiredBond(activeTypeBCount). -/
def postSponsorBond (bondAmount activeTypeBCount tick : Nat) : Option (RequestRow × AuditEvent) :=
  if bondAmount < requiredBond activeTypeBCount then
    Option.none
  else
    Option.some (
      { ceremony := .beta
        status := .commentWindow
        filedTick := tick
        eligibleTick := tick + sponsorCommentTicks
        bondAmount := bondAmount },
      .sponsorshipBondPosted
    )

/-- Polis-beta: finalizeSponsorship enforces ceremony = beta, status = commentWindow, tick >= eligibleTick. -/
def finalizeSponsorship (r : RequestRow) (tick : Nat) : TransitionOutcome :=
  if r.ceremony != .beta then
    { ok := false, reason := .some .notFound, nextRow := r, audit := .none, payloadHasPlaintextDid := false }
  else if r.status != .commentWindow then
    { ok := false, reason := .some .badState, nextRow := r, audit := .none, payloadHasPlaintextDid := false }
  else if tick < r.eligibleTick then
    { ok := false, reason := .some .tooEarly, nextRow := r, audit := .none, payloadHasPlaintextDid := false }
  else
    { ok := true, reason := .none, nextRow := { r with status := .issued }, audit := .typeBSponsored, payloadHasPlaintextDid := false }

/-- Polis-beta: refundBond enforces ceremony = beta, status = issued, bondAmount > 0, 12mo window, meetsMinimums; zeroes bondAmount. -/
def refundBond (r : RequestRow) (meetsMinimums : Bool) (tick : Nat) : TransitionOutcome :=
  if r.ceremony != .beta then
    { ok := false, reason := .some .notFound, nextRow := r, audit := .none, payloadHasPlaintextDid := false }
  else if r.status != .issued || r.bondAmount == 0 then
    { ok := false, reason := .some .badState, nextRow := r, audit := .none, payloadHasPlaintextDid := false }
  else if tick < r.filedTick + refundEligibleTicks then
    { ok := false, reason := .some .tooEarly, nextRow := r, audit := .none, payloadHasPlaintextDid := false }
  else if !meetsMinimums then
    { ok := false, reason := .some .minimumsUnmet, nextRow := r, audit := .none, payloadHasPlaintextDid := false }
  else
    { ok := true, reason := .none, nextRow := { r with bondAmount := 0 }, audit := .sponsorshipBondRefunded, payloadHasPlaintextDid := false }

/-- Polis-beta: slashBond enforces ceremony = beta, status = issued, bondAmount > 0; zeroes bondAmount. -/
def slashBond (r : RequestRow) : TransitionOutcome :=
  if r.ceremony != .beta then
    { ok := false, reason := .some .notFound, nextRow := r, audit := .none, payloadHasPlaintextDid := false }
  else if r.status != .issued || r.bondAmount == 0 then
    { ok := false, reason := .some .badState, nextRow := r, audit := .none, payloadHasPlaintextDid := false }
  else
    { ok := true, reason := .none, nextRow := { r with bondAmount := 0 }, audit := .sponsorshipBondSlashed, payloadHasPlaintextDid := false }

/-- Polis-gamma v3.0 route status codes (D-V3-28). -/
inductive CallerAuth where
  | unauthenticated
  | civicMember
  | government
  deriving DecidableEq

inductive GammaRouteResult where
  | unauthorized401
  | forbiddenInV30_403
  deriving DecidableEq

def gammaSpawnRouteV30 (caller : CallerAuth) : GammaRouteResult :=
  match caller with
  | .unauthenticated => .unauthorized401
  | .civicMember => .forbiddenInV30_403
  | .government => .forbiddenInV30_403

/-! ### P-TYPEBREG-01: Deliberate latency -/

theorem approve_before_eligible_rejected (r : RequestRow) (tick : Nat)
    (hc : r.ceremony = .alpha) (hs : r.status = .pendingReview) (ht : tick < r.eligibleTick) :
    let out := approveCharter r tick
    out.ok = false ∧ out.reason = .some .tooEarly ∧ out.nextRow = r ∧ out.audit = .none := by
  simp [approveCharter, hc, hs, ht]

theorem finalize_before_eligible_rejected (r : RequestRow) (tick : Nat)
    (hc : r.ceremony = .beta) (hs : r.status = .commentWindow) (ht : tick < r.eligibleTick) :
    let out := finalizeSponsorship r tick
    out.ok = false ∧ out.reason = .some .tooEarly ∧ out.nextRow = r ∧ out.audit = .none := by
  simp [finalizeSponsorship, hc, hs, ht]

theorem refund_before_eligible_rejected (r : RequestRow) (meets : Bool) (tick : Nat)
    (hc : r.ceremony = .beta) (hs : r.status = .issued) (hb : r.bondAmount > 0)
    (ht : tick < r.filedTick + refundEligibleTicks) :
    let out := refundBond r meets tick
    out.ok = false ∧ out.reason = .some .tooEarly ∧ out.nextRow = r ∧ out.audit = .none := by
  have hbz : (r.bondAmount == 0) = false := by
    cases h : r.bondAmount with
    | zero => omega
    | succ _ => rfl
  simp [refundBond, hc, hs, hbz, ht]

/-! ### P-TYPEBREG-02: Quarterly charter rate limit -/

theorem charter_rate_limit_refused (alphaThisQuarter tick : Nat)
    (h : alphaThisQuarter ≥ charterQuarterLimit) :
    canFileCharter alphaThisQuarter = false ∧ fileCharter alphaThisQuarter tick = Option.none := by
  have hlt : ¬(alphaThisQuarter < charterQuarterLimit) := by omega
  simp [canFileCharter, fileCharter, h, hlt]

theorem charter_under_limit_allowed (alphaThisQuarter tick : Nat)
    (h : alphaThisQuarter < charterQuarterLimit) :
    canFileCharter alphaThisQuarter = true ∧
      ∃ r, fileCharter alphaThisQuarter tick = Option.some r ∧
        r.ceremony = .alpha ∧ r.status = .pendingReview ∧
        r.eligibleTick = tick + charterReviewTicks := by
  have hge : ¬(alphaThisQuarter ≥ charterQuarterLimit) := by omega
  simp [canFileCharter, fileCharter, h, hge]

/-! ### P-TYPEBREG-03: Nonlinear anti-sybil bond floor (D-V3-25) -/

theorem requiredBond_ge_base (n : Nat) : sponsorBondBase ≤ requiredBond n := by
  simp only [requiredBond, sponsorBondBase]
  have h1 : 1 ≤ n + 1 := Nat.succ_le_succ (Nat.zero_le n)
  have h2 : 1000 ≤ 1000 * (n + 1) := by
    simpa using Nat.mul_le_mul_left 1000 h1
  have h3 : 1000 * (n + 1) ≤ 1000 * (n + 1) * (n + 1) := by
    simpa using Nat.mul_le_mul_left (1000 * (n + 1)) h1
  exact Nat.le_trans h2 h3

theorem requiredBond_strictly_increasing (n : Nat) : requiredBond n < requiredBond (n + 1) := by
  simp only [requiredBond, sponsorBondBase]
  have hlt : n + 1 < n + 1 + 1 := Nat.lt_succ_self (n + 1)
  have h1 : 1000 * (n + 1) < 1000 * (n + 1 + 1) := Nat.mul_lt_mul_of_pos_left hlt (by decide)
  have h2 : 1000 * (n + 1) * (n + 1) < 1000 * (n + 1 + 1) * (n + 1) :=
    Nat.mul_lt_mul_of_pos_right h1 (Nat.succ_pos n)
  have h3 : 1000 * (n + 1 + 1) * (n + 1) < 1000 * (n + 1 + 1) * (n + 1 + 1) :=
    Nat.mul_lt_mul_of_pos_left hlt (Nat.mul_pos (by decide) (Nat.succ_pos (n + 1)))
  exact Nat.lt_trans h2 h3

theorem postSponsorBond_below_floor_rejected (bondAmount activeTypeBCount tick : Nat)
    (h : bondAmount < requiredBond activeTypeBCount) :
    postSponsorBond bondAmount activeTypeBCount tick = Option.none := by
  simp [postSponsorBond, h]

/-! ### P-TYPEBREG-04: At-most-once, mutually exclusive bond disposition -/

theorem refund_zeroes_bond_and_blocks_repeat (r : RequestRow) (meets : Bool) (t1 t2 : Nat)
    (hok : (refundBond r meets t1).ok = true) :
    let after := (refundBond r meets t1).nextRow
    after.bondAmount = 0 ∧
    (refundBond after true t2).ok = false ∧
    (refundBond after true t2).reason = .some .badState ∧
    (slashBond after).ok = false ∧
    (slashBond after).reason = .some .badState := by
  unfold refundBond at hok
  split at hok
  · simp at hok
  · split at hok
    · simp at hok
    · split at hok
      · simp at hok
      · split at hok
        · simp at hok
        · rename_i hcer hst htm hmet
          have hbeta : r.ceremony = .beta := by
            cases hc : r.ceremony <;> simp [hc] at hcer ⊢
          have hstep : refundBond r meets t1 =
              { ok := true, reason := .none, nextRow := { r with bondAmount := 0 },
                audit := .sponsorshipBondRefunded, payloadHasPlaintextDid := false } := by
            simp [refundBond, hcer, hst, htm, hmet]
          dsimp only
          rw [hstep]
          simp [refundBond, slashBond, hbeta]

theorem slash_zeroes_bond_and_blocks_repeat (r : RequestRow) (t2 : Nat)
    (hok : (slashBond r).ok = true) :
    let after := (slashBond r).nextRow
    after.bondAmount = 0 ∧
    (slashBond after).ok = false ∧
    (slashBond after).reason = .some .badState ∧
    (refundBond after true t2).ok = false ∧
    (refundBond after true t2).reason = .some .badState := by
  unfold slashBond at hok
  split at hok
  · simp at hok
  · split at hok
    · simp at hok
    · rename_i hcer hst
      have hbeta : r.ceremony = .beta := by
        cases hc : r.ceremony <;> simp [hc] at hcer ⊢
      have hstep : slashBond r =
          { ok := true, reason := .none, nextRow := { r with bondAmount := 0 },
            audit := .sponsorshipBondSlashed, payloadHasPlaintextDid := false } := by
        simp [slashBond, hcer, hst]
      dsimp only
      rw [hstep]
      simp [refundBond, slashBond, hbeta]

/-! ### P-TYPEBREG-05: Ceremony isolation & v3.0 Polis-gamma hard gate -/

theorem ceremony_isolation_alpha_beta (r : RequestRow) (meets : Bool) (tick : Nat) :
    (r.ceremony = .beta → (approveCharter r tick).ok = false ∧ (approveCharter r tick).reason = .some .notFound) ∧
    (r.ceremony = .alpha → (finalizeSponsorship r tick).ok = false ∧ (finalizeSponsorship r tick).reason = .some .notFound) ∧
    (r.ceremony = .alpha → (refundBond r meets tick).ok = false ∧ (refundBond r meets tick).reason = .some .notFound) ∧
    (r.ceremony = .alpha → (slashBond r).ok = false ∧ (slashBond r).reason = .some .notFound) := by
  refine ⟨?_, ?_, ?_, ?_⟩
  · intro hb; simp [approveCharter, hb]
  · intro ha; simp [finalizeSponsorship, ha]
  · intro ha; simp [refundBond, ha]
  · intro ha; simp [slashBond, ha]

theorem gamma_spawn_forbidden_in_v30 (caller : CallerAuth) (hauth : caller ≠ .unauthenticated) :
    gammaSpawnRouteV30 caller = .forbiddenInV30_403 := by
  cases caller with
  | unauthenticated => contradiction
  | civicMember => rfl
  | government => rfl

/-! ### P-TYPEBREG-06: Audit emission iff commit, hashed DIDs only -/

theorem approve_audit_iff_commit (r : RequestRow) (tick : Nat) :
    let out := approveCharter r tick
    (out.audit ≠ .none ↔ out.ok = true) ∧ out.payloadHasPlaintextDid = false := by
  unfold approveCharter
  split
  · simp
  · split
    · simp
    · split <;> simp

theorem finalize_audit_iff_commit (r : RequestRow) (tick : Nat) :
    let out := finalizeSponsorship r tick
    (out.audit ≠ .none ↔ out.ok = true) ∧ out.payloadHasPlaintextDid = false := by
  unfold finalizeSponsorship
  split
  · simp
  · split
    · simp
    · split <;> simp

theorem refund_audit_iff_commit (r : RequestRow) (meets : Bool) (tick : Nat) :
    let out := refundBond r meets tick
    (out.audit ≠ .none ↔ out.ok = true) ∧ out.payloadHasPlaintextDid = false := by
  unfold refundBond
  split
  · simp
  · split
    · simp
    · split
      · simp
      · split <;> simp

theorem slash_audit_iff_commit (r : RequestRow) :
    let out := slashBond r
    (out.audit ≠ .none ↔ out.ok = true) ∧ out.payloadHasPlaintextDid = false := by
  unfold slashBond
  split
  · simp
  · split <;> simp

end TypeBRegistry

#print axioms TypeBRegistry.approve_before_eligible_rejected
#print axioms TypeBRegistry.finalize_before_eligible_rejected
#print axioms TypeBRegistry.refund_before_eligible_rejected
#print axioms TypeBRegistry.charter_rate_limit_refused
#print axioms TypeBRegistry.charter_under_limit_allowed
#print axioms TypeBRegistry.requiredBond_ge_base
#print axioms TypeBRegistry.requiredBond_strictly_increasing
#print axioms TypeBRegistry.postSponsorBond_below_floor_rejected
#print axioms TypeBRegistry.refund_zeroes_bond_and_blocks_repeat
#print axioms TypeBRegistry.slash_zeroes_bond_and_blocks_repeat
#print axioms TypeBRegistry.ceremony_isolation_alpha_beta
#print axioms TypeBRegistry.gamma_spawn_forbidden_in_v30
#print axioms TypeBRegistry.approve_audit_iff_commit
#print axioms TypeBRegistry.finalize_audit_iff_commit
#print axioms TypeBRegistry.refund_audit_iff_commit
#print axioms TypeBRegistry.slash_audit_iff_commit
