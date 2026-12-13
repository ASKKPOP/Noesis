/-
  P-MARKET-01, P-MARKET-02, P-MARKET-03, P-MARKET-04 (2026-12-13)
  Formal Lean 4 proofs for the Noesis civic marketplace store and route guards
  (`grid/src/marketplace/marketplace-store.ts` and `grid/src/api/routes/market.ts`).

  - P-MARKET-01: Minimum price floor (50 wei, D-44-02) on bids guarantees positive
    IRS fee (>= 1 wei at >= 200 bps) and exact BigInt payout/fee conservation.
  - P-MARKET-02: Dispute authorization requires same Grid, held escrow, and buyer
    or seller complainant; cross-grid calls return `escrowNotFound` (no leak).
  - P-MARKET-03: Bid placement requires active, non-expired listing on the same
    Grid and forbids seller self-bidding.
  - P-MARKET-04: Settlement requires held escrow with both parties confirmed,
    transitions to `settled`, conserves wei, and rejects any second settle call.
-/
namespace Marketplace

def minPriceWei : Nat := 50

def irsFee (amountWei feeBps : Nat) : Nat :=
  (amountWei * feeBps) / 10000

def sellerPayout (amountWei feeBps : Nat) : Nat :=
  amountWei - irsFee amountWei feeBps

inductive ListingStatus where
  | active
  | accepted
  | settled
  | expired
  | cancelled
  deriving DecidableEq, Repr

structure Listing where
  grid : Nat
  seller : Nat
  status : ListingStatus
  expiresAtTick : Nat
  deriving DecidableEq, Repr

inductive BidResult where
  | ok
  | priceTooLow
  | listingNotFound
  | listingNotActive
  | listingExpired
  | selfBidNotAllowed
  deriving DecidableEq, Repr

/-- Model of `MarketplaceStore.placeBid` validation guards. -/
def validateBid
    (listing : Listing)
    (callerGrid bidder offerPrice placedAtTick : Nat) : BidResult :=
  if offerPrice < minPriceWei then
    .priceTooLow
  else if callerGrid ≠ listing.grid then
    .listingNotFound
  else if listing.status ≠ .active then
    .listingNotActive
  else if listing.expiresAtTick ≤ placedAtTick then
    .listingExpired
  else if bidder = listing.seller then
    .selfBidNotAllowed
  else
    .ok

inductive EscrowStatus where
  | held
  | frozen
  | settled
  | refunded
  deriving DecidableEq, Repr

structure Escrow where
  grid : Nat
  buyer : Nat
  seller : Nat
  amountWei : Nat
  status : EscrowStatus
  buyerConfirmed : Bool
  sellerConfirmed : Bool
  deriving DecidableEq, Repr

inductive DisputeResult where
  | ok (next : Escrow)
  | escrowNotFound
  | notParty
  | escrowNotDisputable
  deriving DecidableEq, Repr

/-- Model of `MarketplaceStore.dispute` inside its FOR UPDATE transaction. -/
def disputeEscrow (escrow : Escrow) (callerGrid complainant : Nat) : DisputeResult :=
  if callerGrid ≠ escrow.grid then
    .escrowNotFound
  else if complainant ≠ escrow.buyer ∧ complainant ≠ escrow.seller then
    .notParty
  else if escrow.status ≠ .held then
    .escrowNotDisputable
  else
    .ok { escrow with status := .frozen }

inductive SettleResult where
  | ok (next : Escrow) (payout : Nat) (fee : Nat)
  | escrowNotFound
  | alreadySettled
  | notHeld
  | notBothConfirmed
  deriving DecidableEq, Repr

/-- Model of `MarketplaceStore.settle` inside its FOR UPDATE transaction. -/
def settleEscrow (escrow : Escrow) (callerGrid feeBps : Nat) : SettleResult :=
  if callerGrid ≠ escrow.grid then
    .escrowNotFound
  else if escrow.status = .settled then
    .alreadySettled
  else if escrow.status ≠ .held then
    .notHeld
  else if !escrow.buyerConfirmed || !escrow.sellerConfirmed then
    .notBothConfirmed
  else
    let fee := irsFee escrow.amountWei feeBps
    let payout := sellerPayout escrow.amountWei feeBps
    .ok { escrow with status := .settled } payout fee

/-! ## P-MARKET-01: Minimum price floor & positive IRS fee conservation -/

/-- P-MARKET-01: Any bid below `minPriceWei` (50 wei) is rejected with `priceTooLow`. -/
theorem bid_below_min_rejected
    (listing : Listing) (callerGrid bidder offerPrice placedAtTick : Nat)
    (hLow : offerPrice < minPriceWei) :
    validateBid listing callerGrid bidder offerPrice placedAtTick = .priceTooLow := by
  simp [validateBid, hLow]

/-- P-MARKET-01: At `amountWei >= 50` and `feeBps >= 200` (2%), `irsFee >= 1`. -/
theorem accepted_bid_positive_irs_fee
    (amountWei feeBps : Nat)
    (hAmt : minPriceWei ≤ amountWei)
    (hRate : 200 ≤ feeBps) :
    1 ≤ irsFee amountWei feeBps := by
  unfold irsFee minPriceWei at *
  have hMul : 10000 ≤ amountWei * feeBps := by
    calc 10000 = 50 * 200 := by decide
      _ ≤ amountWei * feeBps := Nat.mul_le_mul hAmt hRate
  omega

/-- P-MARKET-01 / P-MARKET-04: Exact wei conservation between seller payout and IRS fee. -/
theorem settle_exact_conservation
    (amountWei feeBps : Nat)
    (hRate : feeBps ≤ 10000) :
    sellerPayout amountWei feeBps + irsFee amountWei feeBps = amountWei := by
  unfold sellerPayout irsFee
  have hFeeLe : (amountWei * feeBps) / 10000 ≤ amountWei := by
    have hProd : amountWei * feeBps ≤ amountWei * 10000 := Nat.mul_le_mul_left amountWei hRate
    omega
  omega

/-! ## P-MARKET-02: Dispute party AuthZ & cross-grid isolation -/

/-- P-MARKET-02: A cross-grid dispute call returns `escrowNotFound` (never leaks `notParty`). -/
theorem dispute_wrong_grid_not_found
    (escrow : Escrow) (callerGrid complainant : Nat)
    (hWrong : callerGrid ≠ escrow.grid) :
    disputeEscrow escrow callerGrid complainant = .escrowNotFound := by
  simp [disputeEscrow, hWrong]

/-- P-MARKET-02: A non-party on the same Grid is rejected with `notParty`. -/
theorem dispute_non_party_rejected
    (escrow : Escrow) (complainant : Nat)
    (hNotBuyer : complainant ≠ escrow.buyer)
    (hNotSeller : complainant ≠ escrow.seller) :
    disputeEscrow escrow escrow.grid complainant = .notParty := by
  simp [disputeEscrow, hNotBuyer, hNotSeller]

/-- P-MARKET-02: Every accepted dispute is same-grid, held, by buyer or seller, and freezes escrow. -/
theorem dispute_ok_invariants
    (escrow next : Escrow) (callerGrid complainant : Nat)
    (hOk : disputeEscrow escrow callerGrid complainant = .ok next) :
    callerGrid = escrow.grid ∧
    escrow.status = .held ∧
    (complainant = escrow.buyer ∨ complainant = escrow.seller) ∧
    next.status = .frozen := by
  unfold disputeEscrow at hOk
  split at hOk
  · cases hOk
  · rename_i hGrid
    split at hOk
    · cases hOk
    · rename_i hParty
      split at hOk
      · cases hOk
      · rename_i hHeld
        injection hOk with hNext
        subst hNext
        have hEqGrid : callerGrid = escrow.grid := Classical.byContradiction hGrid
        have hEqHeld : escrow.status = .held := Classical.byContradiction hHeld
        have hIsParty : complainant = escrow.buyer ∨ complainant = escrow.seller := by
          by_cases hb : complainant = escrow.buyer
          · exact Or.inl hb
          · by_cases hs : complainant = escrow.seller
            · exact Or.inr hs
            · exact absurd ⟨hb, hs⟩ hParty
        exact ⟨hEqGrid, hEqHeld, hIsParty, rfl⟩

/-! ## P-MARKET-03: Active non-expired listing & no seller self-bidding -/

/-- P-MARKET-03: A bid on an expired active listing is rejected with `listingExpired`. -/
theorem expired_listing_bid_rejected
    (listing : Listing) (bidder offerPrice placedAtTick : Nat)
    (hPrice : minPriceWei ≤ offerPrice)
    (hActive : listing.status = .active)
    (hExp : listing.expiresAtTick ≤ placedAtTick) :
    validateBid listing listing.grid bidder offerPrice placedAtTick = .listingExpired := by
  have hNotLow : ¬ offerPrice < minPriceWei := Nat.not_lt.mpr hPrice
  simp [validateBid, hNotLow, hActive, hExp]

/-- P-MARKET-03: A seller self-bid on an active non-expired listing is rejected with `selfBidNotAllowed`. -/
theorem seller_self_bid_rejected
    (listing : Listing) (offerPrice placedAtTick : Nat)
    (hPrice : minPriceWei ≤ offerPrice)
    (hActive : listing.status = .active)
    (hLive : placedAtTick < listing.expiresAtTick) :
    validateBid listing listing.grid listing.seller offerPrice placedAtTick = .selfBidNotAllowed := by
  have hNotLow : ¬ offerPrice < minPriceWei := Nat.not_lt.mpr hPrice
  have hNotExp : ¬ listing.expiresAtTick ≤ placedAtTick := Nat.not_le.mpr hLive
  simp [validateBid, hNotLow, hActive, hNotExp]

/-- P-MARKET-03 / P-MARKET-01: Every accepted bid satisfies all price, grid, active, expiry, and non-seller guards. -/
theorem valid_bid_invariants
    (listing : Listing) (callerGrid bidder offerPrice placedAtTick : Nat)
    (hOk : validateBid listing callerGrid bidder offerPrice placedAtTick = .ok) :
    minPriceWei ≤ offerPrice ∧
    callerGrid = listing.grid ∧
    listing.status = .active ∧
    placedAtTick < listing.expiresAtTick ∧
    bidder ≠ listing.seller := by
  unfold validateBid at hOk
  split at hOk
  · cases hOk
  · rename_i hNotLow
    split at hOk
    · cases hOk
    · rename_i hGrid
      split at hOk
      · cases hOk
      · rename_i hActive
        split at hOk
        · cases hOk
        · rename_i hNotExp
          split at hOk
          · cases hOk
          · rename_i hNotSeller
            exact ⟨Nat.le_of_not_lt hNotLow,
                   Classical.byContradiction hGrid,
                   Classical.byContradiction hActive,
                   Nat.lt_of_not_le hNotExp,
                   hNotSeller⟩

/-! ## P-MARKET-04: Atomic single-settlement & concurrent confirm/settle safety -/

/-- P-MARKET-04: Settling an already-settled escrow returns `alreadySettled` (no double payout). -/
theorem settle_already_settled_rejected
    (escrow : Escrow) (feeBps : Nat)
    (hSettled : escrow.status = .settled) :
    settleEscrow escrow escrow.grid feeBps = .alreadySettled := by
  simp [settleEscrow, hSettled]

/-- P-MARKET-04: Settling a frozen escrow returns `notHeld`. -/
theorem settle_frozen_rejected
    (escrow : Escrow) (feeBps : Nat)
    (hFrozen : escrow.status = .frozen) :
    settleEscrow escrow escrow.grid feeBps = .notHeld := by
  simp [settleEscrow, hFrozen]

/-- P-MARKET-04: Every successful settlement requires held + both confirmed, transitions to settled, and conserves wei. -/
theorem settle_ok_invariants
    (escrow next : Escrow) (callerGrid feeBps payout fee : Nat)
    (hRate : feeBps ≤ 10000)
    (hOk : settleEscrow escrow callerGrid feeBps = .ok next payout fee) :
    callerGrid = escrow.grid ∧
    escrow.status = .held ∧
    escrow.buyerConfirmed = true ∧
    escrow.sellerConfirmed = true ∧
    next.status = .settled ∧
    payout + fee = escrow.amountWei := by
  unfold settleEscrow at hOk
  split at hOk
  · cases hOk
  · rename_i hGrid
    split at hOk
    · cases hOk
    · split at hOk
      · cases hOk
      · rename_i hHeld
        split at hOk
        · cases hOk
        · rename_i hConf
          injection hOk with hNext hPayout hFee
          subst hNext hPayout hFee
          have hEqGrid : callerGrid = escrow.grid := Classical.byContradiction hGrid
          have hEqHeld : escrow.status = .held := Classical.byContradiction hHeld
          have hBoth : escrow.buyerConfirmed = true ∧ escrow.sellerConfirmed = true := by
            cases hb : escrow.buyerConfirmed <;> cases hs : escrow.sellerConfirmed <;> simp [hb, hs] at hConf
            exact ⟨rfl, rfl⟩
          exact ⟨hEqGrid, hEqHeld, hBoth.1, hBoth.2, rfl, settle_exact_conservation escrow.amountWei feeBps hRate⟩

/-- P-MARKET-04: A second settle call on the resulting escrow always returns `alreadySettled`. -/
theorem settle_second_call_fails
    (escrow next : Escrow) (callerGrid feeBps payout fee : Nat)
    (hRate : feeBps ≤ 10000)
    (hOk : settleEscrow escrow callerGrid feeBps = .ok next payout fee) :
    settleEscrow next callerGrid feeBps = .alreadySettled := by
  have hInv := settle_ok_invariants escrow next callerGrid feeBps payout fee hRate hOk
  have hSameGrid : next.grid = escrow.grid := by
    unfold settleEscrow at hOk
    split at hOk
    · cases hOk
    · split at hOk
      · cases hOk
      · split at hOk
        · cases hOk
        · split at hOk
          · cases hOk
          · injection hOk with hNext _ _
            subst hNext
            rfl
  rw [hInv.1, ← hSameGrid]
  exact settle_already_settled_rejected next feeBps hInv.2.2.2.2.1

end Marketplace

#print axioms Marketplace.bid_below_min_rejected
#print axioms Marketplace.accepted_bid_positive_irs_fee
#print axioms Marketplace.settle_exact_conservation
#print axioms Marketplace.dispute_wrong_grid_not_found
#print axioms Marketplace.dispute_non_party_rejected
#print axioms Marketplace.dispute_ok_invariants
#print axioms Marketplace.expired_listing_bid_rejected
#print axioms Marketplace.seller_self_bid_rejected
#print axioms Marketplace.valid_bid_invariants
#print axioms Marketplace.settle_already_settled_rejected
#print axioms Marketplace.settle_frozen_rejected
#print axioms Marketplace.settle_ok_invariants
#print axioms Marketplace.settle_second_call_fails
