/-
  Triple Verification (Class A) for Type-B Sponsorship Bond Refund, Sponsor
  AuthZ, and Atomic Ceremony State Transitions (`TypeBRegistryStore` &
  `POST /api/v1/registry/type-b/:requestId/bond-refund`).

  Properties proved:
    P-TYPEB-REFUND-01  At-most-once refund, treasury+sponsor wei conservation,
                       refund/slash mutual exclusion, and treasury-shortfall rollback.
    P-TYPEB-REFUND-02  Only the registered sponsor (civic_member) or government
                       may trigger a bond refund; non-sponsors leave state untouched.
    P-TYPEB-STATE-01   Polis-alpha charter approval and Polis-beta sponsorship
                       finalization each transition to issued at most once.
-/

namespace TypeBRefund

inductive AlphaStatus where
  | pendingReview
  | issued
  deriving DecidableEq, Repr

inductive BetaStatus where
  | commentWindow
  | issued
  deriving DecidableEq, Repr

inductive CallerRole where
  | sponsor
  | government
  | nonSponsorCivic
  | visitor
  deriving DecidableEq, Repr

def isAuthorizedForRefund : CallerRole → Bool
  | .sponsor => true
  | .government => true
  | .nonSponsorCivic => false
  | .visitor => false

inductive Action where
  | approveCharter (tick : Nat)
  | finalizeSponsorship (tick : Nat)
  | refundBond (caller : CallerRole) (meetsMinimums : Bool) (tick : Nat)
  | slashBond
  deriving DecidableEq, Repr

structure RegistryState where
  postedBond : Nat
  initTreasury : Nat
  initSponsorBal : Nat
  alphaEligibleTick : Nat
  betaEligibleTick : Nat
  refundEligibleTick : Nat
  alphaStatus : AlphaStatus
  betaStatus : BetaStatus
  betaBond : Nat
  treasury : Nat
  sponsorBal : Nat
  otherBal : Nat
  refundCount : Nat
  slashCount : Nat
  totalRefunded : Nat
  alphaIssuedCount : Nat
  betaIssuedCount : Nat
  deriving DecidableEq, Repr

def initState (postedBond initTreasury initSponsorBal alphaElig betaElig refundElig : Nat) :
    RegistryState :=
  { postedBond := postedBond
    initTreasury := initTreasury
    initSponsorBal := initSponsorBal
    alphaEligibleTick := alphaElig
    betaEligibleTick := betaElig
    refundEligibleTick := refundElig
    alphaStatus := .pendingReview
    betaStatus := .commentWindow
    betaBond := postedBond
    treasury := initTreasury
    sponsorBal := initSponsorBal
    otherBal := 0
    refundCount := 0
    slashCount := 0
    totalRefunded := 0
    alphaIssuedCount := 0
    betaIssuedCount := 0 }

def step (s : RegistryState) : Action → RegistryState
  | .approveCharter tick =>
      if s.alphaStatus = .pendingReview ∧ tick ≥ s.alphaEligibleTick then
        { s with alphaStatus := .issued, alphaIssuedCount := s.alphaIssuedCount + 1 }
      else s
  | .finalizeSponsorship tick =>
      if s.betaStatus = .commentWindow ∧ tick ≥ s.betaEligibleTick then
        { s with betaStatus := .issued, betaIssuedCount := s.betaIssuedCount + 1 }
      else s
  | .refundBond caller meetsMinimums tick =>
      if isAuthorizedForRefund caller = true
          ∧ s.betaStatus = .issued
          ∧ s.betaBond > 0
          ∧ tick ≥ s.refundEligibleTick
          ∧ meetsMinimums = true
          ∧ s.treasury ≥ s.betaBond then
        { s with
            betaBond := 0
            treasury := s.treasury - s.betaBond
            sponsorBal := s.sponsorBal + s.betaBond
            refundCount := s.refundCount + 1
            totalRefunded := s.totalRefunded + s.betaBond }
      else s
  | .slashBond =>
      if s.betaStatus = .issued ∧ s.betaBond > 0 then
        { s with betaBond := 0, slashCount := s.slashCount + 1 }
      else s

def runTrace (s : RegistryState) : List Action → RegistryState
  | [] => s
  | a :: rest => runTrace (step s a) rest

def Invariant (s : RegistryState) : Prop :=
  (s.alphaStatus = .pendingReview → s.alphaIssuedCount = 0) ∧
  (s.alphaStatus = .issued → s.alphaIssuedCount = 1) ∧
  (s.betaStatus = .commentWindow → s.betaIssuedCount = 0) ∧
  (s.betaStatus = .issued → s.betaIssuedCount = 1) ∧
  (s.refundCount + s.slashCount = 0 → s.betaBond = s.postedBond ∧ s.totalRefunded = 0) ∧
  (s.refundCount + s.slashCount = 1 → s.betaBond = 0) ∧
  s.refundCount + s.slashCount ≤ 1 ∧
  s.totalRefunded ≤ s.postedBond ∧
  s.treasury + s.sponsorBal + s.otherBal = s.initTreasury + s.initSponsorBal ∧
  s.otherBal = 0

theorem init_invariant (b t sp ae be re : Nat) :
    Invariant (initState b t sp ae be re) := by
  simp [Invariant, initState]

theorem step_preserves_invariant (s : RegistryState) (a : Action) (h : Invariant s) :
    Invariant (step s a) := by
  rcases h with ⟨ha0, ha1, hb0, hb1, hbc0, hbc1, hsum, href, hcons, hoth⟩
  cases a with
  | approveCharter tick =>
      simp only [step]
      split
      · rename_i hcond
        have ha : s.alphaIssuedCount = 0 := ha0 hcond.1
        simp only [Invariant]
        refine ⟨?_, ?_, hb0, hb1, hbc0, hbc1, hsum, href, hcons, hoth⟩
        · intro hc; cases hc
        · intro _; omega
      · exact ⟨ha0, ha1, hb0, hb1, hbc0, hbc1, hsum, href, hcons, hoth⟩
  | finalizeSponsorship tick =>
      simp only [step]
      split
      · rename_i hcond
        have hb : s.betaIssuedCount = 0 := hb0 hcond.1
        simp only [Invariant]
        refine ⟨ha0, ha1, ?_, ?_, hbc0, hbc1, hsum, href, hcons, hoth⟩
        · intro hc; cases hc
        · intro _; omega
      · exact ⟨ha0, ha1, hb0, hb1, hbc0, hbc1, hsum, href, hcons, hoth⟩
  | refundBond caller meetsMinimums tick =>
      simp only [step]
      split
      · rename_i hcond
        rcases hcond with ⟨_, _, hpos, _, _, htre⟩
        have hzero : s.refundCount + s.slashCount = 0 := by
          by_cases hz : s.refundCount + s.slashCount = 0
          · exact hz
          · have hone : s.refundCount + s.slashCount = 1 := by omega
            have hbz : s.betaBond = 0 := hbc1 hone
            omega
        have hpair : s.betaBond = s.postedBond ∧ s.totalRefunded = 0 := hbc0 hzero
        simp only [Invariant]
        refine ⟨ha0, ha1, hb0, hb1, ?_, ?_, ?_, ?_, ?_, hoth⟩
        · intro hc; omega
        · intro _; trivial
        · omega
        · omega
        · omega
      · exact ⟨ha0, ha1, hb0, hb1, hbc0, hbc1, hsum, href, hcons, hoth⟩
  | slashBond =>
      simp only [step]
      split
      · rename_i hcond
        rcases hcond with ⟨_, hpos⟩
        have hzero : s.refundCount + s.slashCount = 0 := by
          by_cases hz : s.refundCount + s.slashCount = 0
          · exact hz
          · have hone : s.refundCount + s.slashCount = 1 := by omega
            have hbz : s.betaBond = 0 := hbc1 hone
            omega
        simp only [Invariant]
        refine ⟨ha0, ha1, hb0, hb1, ?_, ?_, ?_, href, hcons, hoth⟩
        · intro hc; omega
        · intro _; trivial
        · omega
      · exact ⟨ha0, ha1, hb0, hb1, hbc0, hbc1, hsum, href, hcons, hoth⟩

theorem step_preserves_inits (s : RegistryState) (a : Action) :
    (step s a).initTreasury = s.initTreasury ∧
    (step s a).initSponsorBal = s.initSponsorBal ∧
    (step s a).postedBond = s.postedBond := by
  cases a <;> simp only [step] <;> split <;> exact ⟨rfl, rfl, rfl⟩

theorem trace_preserves_inits (s : RegistryState) (trace : List Action) :
    (runTrace s trace).initTreasury = s.initTreasury ∧
    (runTrace s trace).initSponsorBal = s.initSponsorBal ∧
    (runTrace s trace).postedBond = s.postedBond := by
  induction trace generalizing s with
  | nil => exact ⟨rfl, rfl, rfl⟩
  | cons a rest ih =>
      have h1 := step_preserves_inits s a
      have h2 := ih (step s a)
      exact ⟨h2.1.trans h1.1, h2.2.1.trans h1.2.1, h2.2.2.trans h1.2.2⟩

theorem trace_preserves_invariant (s : RegistryState) (trace : List Action) (h : Invariant s) :
    Invariant (runTrace s trace) := by
  induction trace generalizing s with
  | nil => exact h
  | cons a rest ih => exact ih (step s a) (step_preserves_invariant s a h)

/-- P-TYPEB-REFUND-01: At most one refund, total refunded <= postedBond, and wei conserved. -/
theorem at_most_once_refund_and_conservation
    (b t sp ae be re : Nat) (trace : List Action) :
    let final := runTrace (initState b t sp ae be re) trace
    final.refundCount ≤ 1 ∧
    final.totalRefunded ≤ b ∧
    final.treasury + final.sponsorBal + final.otherBal = t + sp := by
  dsimp only
  have h := trace_preserves_invariant (initState b t sp ae be re) trace (init_invariant b t sp ae be re)
  have hi := trace_preserves_inits (initState b t sp ae be re) trace
  rcases h with ⟨_, _, _, _, _, _, hsum, href, hcons, _⟩
  refine ⟨?_, ?_, ?_⟩
  · omega
  · rw [hi.2.2] at href; exact href
  · rw [hi.1, hi.2.1] at hcons; exact hcons

/-- P-TYPEB-REFUND-01: Refund and slash are mutually exclusive. -/
theorem refund_slash_mutex (b t sp ae be re : Nat) (trace : List Action) :
    let final := runTrace (initState b t sp ae be re) trace
    ¬ (final.refundCount > 0 ∧ final.slashCount > 0) := by
  dsimp only
  have h := trace_preserves_invariant (initState b t sp ae be re) trace (init_invariant b t sp ae be re)
  rcases h with ⟨_, _, _, _, _, _, hsum, _, _, _⟩
  omega

/-- P-TYPEB-REFUND-01: Treasury shortfall rolls back leaving bond & balances unchanged. -/
theorem insufficient_treasury_preserves_state
    (s : RegistryState) (caller : CallerRole) (meets : Bool) (tick : Nat)
    (hshort : s.treasury < s.betaBond) :
    step s (.refundBond caller meets tick) = s := by
  simp only [step]
  split
  · rename_i hcond
    have : s.treasury ≥ s.betaBond := hcond.2.2.2.2.2
    omega
  · rfl

/-- P-TYPEB-REFUND-02: Non-sponsor civic members and visitors can never trigger a refund. -/
theorem non_sponsor_cannot_refund
    (s : RegistryState) (caller : CallerRole) (meets : Bool) (tick : Nat)
    (hunauth : caller = .nonSponsorCivic ∨ caller = .visitor) :
    step s (.refundBond caller meets tick) = s := by
  rcases hunauth with rfl | rfl <;> simp [step, isAuthorizedForRefund]

/-- P-TYPEB-STATE-01: Charter approval & sponsorship finalization each happen at most once. -/
theorem single_ceremony_issuance (b t sp ae be re : Nat) (trace : List Action) :
    let final := runTrace (initState b t sp ae be re) trace
    final.alphaIssuedCount ≤ 1 ∧ final.betaIssuedCount ≤ 1 := by
  have h := trace_preserves_invariant (initState b t sp ae be re) trace (init_invariant b t sp ae be re)
  rcases h with ⟨ha0, ha1, hb0, hb1, _, _, _, _, _, _⟩
  constructor
  · cases hst : (runTrace (initState b t sp ae be re) trace).alphaStatus with
    | pendingReview => have := ha0 hst; omega
    | issued => have := ha1 hst; omega
  · cases hst : (runTrace (initState b t sp ae be re) trace).betaStatus with
    | commentWindow => have := hb0 hst; omega
    | issued => have := hb1 hst; omega

#print axioms at_most_once_refund_and_conservation
#print axioms refund_slash_mutex
#print axioms insufficient_treasury_preserves_state
#print axioms non_sponsor_cannot_refund
#print axioms single_ceremony_issuance

end TypeBRefund
