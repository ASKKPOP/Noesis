/-
  Wave-J2 — Grid lifetime tick for procurement & marketplace, expired-listing accept guard,
  procurement bid caps — Lean 4 proofs.

  These are statements about a model of the code (field names and branch order follow
  grid/src/util/lifetime-tick.ts, grid/src/economy/procurement-store.ts,
  grid/src/marketplace/marketplace-store.ts and grid/src/marketplace/settlement-timeout.ts);
  the property test runs the real code.

  Properties verified:
    - P-LIFETICK-01: the lifetime tick (ticksBeforeStart + clock tick) never goes back across a
                     restart and grows by one per clock tick, so a procurement deadline written as
                     a lifetime tick is passed for good once enough ticks have run: placeBid /
                     takeAtBudget refuse it (notice_expired) and the reopen-on-fail cancels it,
                     whatever restarts happen. The boot tick alone does not have this property.
    - P-LIFETICK-02: marketplace expiry and the settlement timeout compare lifetime ticks, so a
                     listing that expired stays expired and a held escrow's timeout elapses after
                     its ticks, across restarts.
    - P-MKTACCEPT-01: acceptBid (branch order of the code) succeeds only while the listing is
                     unexpired (lifetime tick < expires_at_tick; a missing expiry is expired);
                     a successful accept moves exactly the price from the buyer into escrow.
    - P-PROCBID-02:  placeBid keeps at most one 'submitted' bid per bidder on a notice and only
                     stores artifact specs of at most 4000 characters.
-/

namespace WaveJ2

-- ============================================================================
-- 1. The lifetime tick (util/lifetime-tick.ts) — P-LIFETICK-01 / P-LIFETICK-02
-- ============================================================================

/-- `before` = ticksBeforeStart (ticks of every earlier boot), `boot` = launcher.clock.currentTick. -/
structure Clock where
  before : Nat
  boot : Nat
  deriving Repr, DecidableEq

/-- lifetimeTick(ticksBeforeStart, clockTick) = ticksBeforeStart + clockTick. -/
def Clock.life (c : Clock) : Nat := c.before + c.boot

inductive Ev where
  | tick      -- the clock advances
  | restart   -- the Grid restarts: the clock starts again from 0
  deriving Repr, DecidableEq

def step (c : Clock) : Ev → Clock
  | .tick    => { before := c.before, boot := c.boot + 1 }
  | .restart => { before := c.before + c.boot, boot := 0 }

def run (c : Clock) : List Ev → Clock
  | []      => c
  | e :: es => run (step c e) es

def ticks : List Ev → Nat
  | []             => 0
  | .tick :: es    => ticks es + 1
  | .restart :: es => ticks es

/-- P-LIFETICK-01: a restart never moves the lifetime tick. -/
theorem lifetick_restart_keeps (c : Clock) : (step c .restart).life = c.life := by
  simp [step, Clock.life]

/-- P-LIFETICK-01: after any run of ticks and restarts the lifetime tick has grown by exactly
    the number of ticks. -/
theorem lifetick_run (c : Clock) (es : List Ev) : (run c es).life = c.life + ticks es := by
  induction es generalizing c with
  | nil => simp [run, ticks]
  | cons e es ih =>
    cases e with
    | tick =>
      show (run (step c .tick) es).life = c.life + (ticks es + 1)
      rw [ih]; simp only [step, Clock.life]; omega
    | restart =>
      show (run (step c .restart) es).life = c.life + ticks es
      rw [ih]; simp only [step, Clock.life]; omega

/-- procurement-store.ts placeBid / takeAtBudget: `currentTick > deadline_tick` → notice_expired. -/
def deadlineOpen (now deadline : Nat) : Bool := decide (now ≤ deadline)

/-- P-LIFETICK-01: a notice issued at lifetime tick `c.life` with `deadline_offset_ticks = off`
    (deadline = c.life + off) is closed to bids and takes once more than `off` ticks have run,
    whatever restarts happened in between. -/
theorem lifetick_deadline_stays_passed (c : Clock) (off : Nat) (es : List Ev)
    (h : off < ticks es) : deadlineOpen (run c es).life (c.life + off) = false := by
  simp only [deadlineOpen, lifetick_run, decide_eq_false_iff_not]
  omega

/-- The defect P-LIFETICK-01 fixes: compared with the boot tick, the same expired deadline is
    open again after a restart. -/
theorem boot_tick_reopens_expired :
    ∃ (c : Clock) (es : List Ev) (off : Nat),
      deadlineOpen (run c es).boot (c.life + off) = true ∧
      deadlineOpen (run c es).life (c.life + off) = false :=
  ⟨⟨0, 5⟩, [.restart, .tick], 0, by decide, by decide⟩

inductive NoticeStatus where
  | open
  | cancelled
  deriving Repr, DecidableEq

/-- procurement-store.ts inspect (fail): `takeable = landFree && currentTick <= deadline_tick`. -/
def reopenStatus (landFree : Bool) (now deadline : Nat) : NoticeStatus :=
  if landFree && decide (now ≤ deadline) then .open else .cancelled

/-- P-LIFETICK-01: a failed job reopens only while the lifetime tick is within the deadline. -/
theorem lifetick_reopen_only_before_deadline (landFree : Bool) (now deadline : Nat)
    (h : reopenStatus landFree now deadline = .open) : now ≤ deadline := by
  unfold reopenStatus at h
  by_cases hc : (landFree && decide (now ≤ deadline)) = true
  · simp only [Bool.and_eq_true, decide_eq_true_eq] at hc
    exact hc.2
  · rw [if_neg hc] at h
    exact absurd h (by decide)

-- ============================================================================
-- 2. Marketplace expiry & settlement timeout — P-LIFETICK-02
-- ============================================================================

/-- marketplace-store.ts browseListings / placeBid: `expires_at_tick > currentTick`. -/
def listingLive (expiresAt now : Nat) : Bool := decide (now < expiresAt)

/-- P-LIFETICK-02: a listing created at lifetime tick `c.life` with `expires_in_ticks = e` is
    not live once `e` ticks have run, whatever restarts happened. -/
theorem lifetick_listing_stays_expired (c : Clock) (e : Nat) (es : List Ev)
    (h : e ≤ ticks es) : listingLive (c.life + e) (run c es).life = false := by
  simp only [listingLive, lifetick_run, decide_eq_false_iff_not]
  omega

/-- settlement-timeout.ts / listExpiredEscrows: `accepted_at_tick + timeout < currentTick`. -/
def sweepFreezes (acceptedAt timeout now : Nat) : Bool := decide (acceptedAt + timeout < now)

/-- P-LIFETICK-02: an escrow accepted at lifetime tick `c.life` is due for the sweep once more
    than `timeout` ticks have run, however often the Grid restarted. -/
theorem lifetick_escrow_timeout_elapses (c : Clock) (timeout : Nat) (es : List Ev)
    (h : timeout < ticks es) : sweepFreezes c.life timeout (run c es).life = true := by
  simp only [sweepFreezes, lifetick_run, decide_eq_true_eq]
  omega

/-- P-LIFETICK-02: an escrow the sweep leaves held is still inside its timeout. -/
theorem lifetick_held_within_timeout (acceptedAt timeout now : Nat)
    (h : sweepFreezes acceptedAt timeout now = false) : now ≤ acceptedAt + timeout := by
  simp only [sweepFreezes, decide_eq_false_iff_not] at h
  omega

-- ============================================================================
-- 3. acceptBid — P-MKTACCEPT-01
-- ============================================================================

inductive AcceptErr where
  | bidNotPending
  | listingNotActive
  | notSeller
  | listingExpired
  | selfBidNotAllowed
  | priceTooLow
  | insufficientWei
  deriving Repr, DecidableEq

/-- The rows acceptBid reads under its lock, and the buyer's balance. `listingExpiresAt = none`
    models a missing or non-numeric expires_at_tick (`Number.isFinite` false). -/
structure AcceptIn where
  bidPending : Bool
  listingActive : Bool
  sellerMatches : Bool
  listingExpiresAt : Option Nat
  selfBid : Bool
  offerPrice : Nat
  buyerBalance : Nat
  now : Nat
  deriving Repr, DecidableEq

/-- MIN_LISTING_PRICE_WEI. -/
def minPrice : Nat := 50

def expiredAt (exp : Option Nat) (now : Nat) : Bool :=
  match exp with
  | none   => true
  | some e => decide (e ≤ now)

/-- acceptBid, branch order of marketplace-store.ts. Ok = (buyer balance after, escrow amount). -/
def acceptBid (a : AcceptIn) : Except AcceptErr (Nat × Nat) :=
  if !a.bidPending then .error .bidNotPending
  else if !a.listingActive then .error .listingNotActive
  else if !a.sellerMatches then .error .notSeller
  else if expiredAt a.listingExpiresAt a.now then .error .listingExpired
  else if a.selfBid then .error .selfBidNotAllowed
  else if a.offerPrice < minPrice then .error .priceTooLow
  else if a.buyerBalance < a.offerPrice then .error .insufficientWei
  else .ok (a.buyerBalance - a.offerPrice, a.offerPrice)

/-- P-MKTACCEPT-01: an accept that succeeds was on an unexpired listing. -/
theorem mktaccept_ok_unexpired (a : AcceptIn) (r : Nat × Nat) (h : acceptBid a = .ok r) :
    ∃ e, a.listingExpiresAt = some e ∧ a.now < e := by
  unfold acceptBid at h
  split at h; · cases h
  split at h; · cases h
  split at h; · cases h
  split at h; · cases h
  rename_i hexp
  cases hle : a.listingExpiresAt with
  | none => simp [expiredAt, hle] at hexp
  | some e =>
    refine ⟨e, rfl, ?_⟩
    simp only [expiredAt, hle, decide_eq_true_eq] at hexp
    omega

/-- P-MKTACCEPT-01: a pending bid on an active listing, accepted by its seller, is refused with
    listing_expired once the listing has expired — before any debit. -/
theorem mktaccept_expired_refused (a : AcceptIn) (e : Nat)
    (hp : a.bidPending = true) (ha : a.listingActive = true) (hs : a.sellerMatches = true)
    (he : a.listingExpiresAt = some e) (hn : e ≤ a.now) :
    acceptBid a = .error .listingExpired := by
  simp [acceptBid, hp, ha, hs, he, expiredAt, hn]

/-- P-MKTACCEPT-01: a successful accept moves exactly the price from the buyer into escrow. -/
theorem mktaccept_conserves (a : AcceptIn) (b esc : Nat) (h : acceptBid a = .ok (b, esc)) :
    b + esc = a.buyerBalance := by
  unfold acceptBid at h
  split at h; · cases h
  split at h; · cases h
  split at h; · cases h
  split at h; · cases h
  split at h; · cases h
  split at h; · cases h
  split at h; · cases h
  rename_i hbal
  injection h with h
  injection h with h1 h2
  omega

-- ============================================================================
-- 4. Procurement placeBid caps — P-PROCBID-02
-- ============================================================================

/-- MAX_ARTIFACT_SPEC_CHARS. -/
def maxSpec : Nat := 4000

structure Bid where
  bidder : Nat
  submitted : Bool
  specLen : Nat
  deriving Repr, DecidableEq

inductive BidErr where
  | invalidArtifactSpec
  | noticeNotOpen
  | noticeExpired
  | alreadyBid
  deriving Repr, DecidableEq

/-- How many 'submitted' bids `d` holds on the notice. -/
def liveCount (bs : List Bid) (d : Nat) : Nat :=
  (bs.filter (fun b => b.submitted && b.bidder == d)).length

/-- placeBid, branch order of procurement-store.ts (spec cap before the transaction; then, under
    the notice lock: open, deadline, one live bid per bidder). -/
def placeBid (bs : List Bid) (d len : Nat) (isOpen : Bool) (now deadline : Nat) :
    Except BidErr (List Bid) :=
  if len > maxSpec then .error .invalidArtifactSpec
  else if !isOpen then .error .noticeNotOpen
  else if now > deadline then .error .noticeExpired
  else if liveCount bs d > 0 then .error .alreadyBid
  else .ok (bs ++ [⟨d, true, len⟩])

theorem liveCount_append (bs : List Bid) (b : Bid) (x : Nat) :
    liveCount (bs ++ [b]) x = liveCount bs x + (if b.submitted && b.bidder == x then 1 else 0) := by
  unfold liveCount
  rw [List.filter_append, List.length_append]
  by_cases h : (b.submitted && b.bidder == x) = true
  · simp [List.filter, h]
  · simp [List.filter, h]

/-- P-PROCBID-02: placeBid keeps every bidder at no more than one live bid. -/
theorem procbid_one_live (bs bs' : List Bid) (d len : Nat) (isOpen : Bool) (now deadline : Nat)
    (hinv : ∀ x, liveCount bs x ≤ 1)
    (h : placeBid bs d len isOpen now deadline = .ok bs') :
    ∀ x, liveCount bs' x ≤ 1 := by
  unfold placeBid at h
  split at h; · cases h
  split at h; · cases h
  split at h; · cases h
  rename_i hnone
  split at h; · cases h
  injection h with h
  subst h
  intro x
  rw [liveCount_append]
  by_cases hx : d = x
  · subst hx
    have h0 : liveCount bs d = 0 := by omega
    simp [h0]
  · have hne : (d == x) = false := by simp [hx]
    have := hinv x
    simp [hne]
    omega

/-- P-PROCBID-02: placeBid stores only specs within MAX_ARTIFACT_SPEC_CHARS. -/
theorem procbid_spec_cap (bs bs' : List Bid) (d len : Nat) (isOpen : Bool) (now deadline : Nat)
    (hinv : ∀ b ∈ bs, b.specLen ≤ maxSpec)
    (h : placeBid bs d len isOpen now deadline = .ok bs') :
    ∀ b ∈ bs', b.specLen ≤ maxSpec := by
  unfold placeBid at h
  split at h; · cases h
  rename_i hlen
  split at h; · cases h
  split at h; · cases h
  split at h; · cases h
  injection h with h
  subst h
  intro b hb
  rw [List.mem_append] at hb
  rcases hb with hb | hb
  · exact hinv b hb
  · simp at hb
    subst hb
    simp only
    omega

/-- P-PROCBID-02: a second bid by the same bidder is refused (already_bid), whatever it offers. -/
theorem procbid_second_refused (bs : List Bid) (d len : Nat) (now deadline : Nat)
    (hlen : len ≤ maxSpec) (hnow : now ≤ deadline) (hlive : 0 < liveCount bs d) :
    placeBid bs d len true now deadline = .error .alreadyBid := by
  have h1 : ¬ len > maxSpec := by omega
  have h2 : ¬ now > deadline := by omega
  simp [placeBid, h1, h2, hlive]

end WaveJ2

#print axioms WaveJ2.lifetick_run
#print axioms WaveJ2.lifetick_deadline_stays_passed
#print axioms WaveJ2.boot_tick_reopens_expired
#print axioms WaveJ2.lifetick_reopen_only_before_deadline
#print axioms WaveJ2.lifetick_listing_stays_expired
#print axioms WaveJ2.lifetick_escrow_timeout_elapses
#print axioms WaveJ2.lifetick_held_within_timeout
#print axioms WaveJ2.mktaccept_ok_unexpired
#print axioms WaveJ2.mktaccept_expired_refused
#print axioms WaveJ2.mktaccept_conserves
#print axioms WaveJ2.procbid_one_live
#print axioms WaveJ2.procbid_spec_cap
#print axioms WaveJ2.procbid_second_refused
