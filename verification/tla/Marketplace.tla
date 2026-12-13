--------------------------- MODULE Marketplace ---------------------------
(* P-MARKET-01, P-MARKET-02, P-MARKET-03, P-MARKET-04 (2026-12-13)
   Formal TLA+ model of the Noesis civic marketplace listing, bid, escrow,
   settlement, and dispute state machine (grid/src/marketplace/marketplace-store.ts
   and grid/src/api/routes/market.ts).

   Properties verified:
   - P-MARKET-01: Every accepted bid and escrow satisfies offer_price_wei >= 50
     (MIN_LISTING_PRICE_WEI, D-44-02), guaranteeing irsFee >= 1 at 2% fee rate
     and exact BigInt conservation (sellerPayout + irsFee = amountWei).
   - P-MARKET-02: Only the buyer or seller of this Grid's held escrow may open
     a dispute (both HTTP route pre-check with AND grid_name = ? and store
     FOR UPDATE transaction). Cross-grid or non-party calls never freeze the
     escrow or create a dispute record.
   - P-MARKET-03: Bids are written only for an active, non-expired listing
     (expires_at_tick > placedAtTick) in the same Grid, and never by the
     listing's seller (no seller self-bidding).
   - P-MARKET-04: An escrow settles at most once (only when held and both
     parties confirmed); concurrent or repeat confirm/settle on a settled or
     frozen escrow is refused without double-crediting, and total wei across
     accounts, treasury, and held/frozen escrow is strictly conserved. *)

EXTENDS Integers, FiniteSets

CONSTANTS
    Grids,
    Actors,
    ListingGrid,
    Seller,
    MinPrice,
    OfferPrices,
    ExpiresAt,
    MaxTick,
    MaxSteps,
    InitialBuyerBal

VARIABLES
    tick,
    step,
    listingStatus,
    bids,
    expiredBidWritten,
    escrow,
    escrowGrid,
    escrowBuyer,
    escrowAmt,
    buyerConfirmed,
    sellerConfirmed,
    settleCount,
    lastIrsFee,
    disputes,
    bal,
    treasury

vars == <<
    tick, step, listingStatus, bids, expiredBidWritten,
    escrow, escrowGrid, escrowBuyer, escrowAmt,
    buyerConfirmed, sellerConfirmed, settleCount, lastIrsFee,
    disputes, bal, treasury
>>

Init ==
    /\ tick = 1
    /\ step = 0
    /\ listingStatus = "active"
    /\ bids = {}
    /\ expiredBidWritten = FALSE
    /\ escrow = "none"
    /\ escrowGrid = "none"
    /\ escrowBuyer = "none"
    /\ escrowAmt = 0
    /\ buyerConfirmed = FALSE
    /\ sellerConfirmed = FALSE
    /\ settleCount = 0
    /\ lastIrsFee = 0
    /\ disputes = {}
    /\ bal = [u \in Actors |-> IF u = Seller THEN 0 ELSE InitialBuyerBal]
    /\ treasury = 0

AdvanceTick ==
    /\ step < MaxSteps
    /\ tick < MaxTick
    /\ tick' = tick + 1
    /\ step' = step + 1
    /\ UNCHANGED <<listingStatus, bids, expiredBidWritten, escrow, escrowGrid,
                   escrowBuyer, escrowAmt, buyerConfirmed, sellerConfirmed,
                   settleCount, lastIrsFee, disputes, bal, treasury>>

(* Place a bid: enforces P-MARKET-01 (p >= MinPrice) and P-MARKET-03
   (same grid, active, tick < ExpiresAt, bidder # Seller). *)
PlaceBid(g, u, p) ==
    /\ step < MaxSteps
    /\ IF /\ p >= MinPrice
          /\ g = ListingGrid
          /\ listingStatus = "active"
          /\ tick < ExpiresAt
          /\ u # Seller
       THEN /\ bids' = bids \cup {<<g, u, p>>}
            /\ expiredBidWritten' = (expiredBidWritten \/ tick >= ExpiresAt)
            /\ step' = step + 1
            /\ UNCHANGED <<tick, listingStatus, escrow, escrowGrid, escrowBuyer,
                           escrowAmt, buyerConfirmed, sellerConfirmed,
                           settleCount, lastIrsFee, disputes, bal, treasury>>
       ELSE /\ step' = step + 1
            /\ UNCHANGED <<tick, listingStatus, bids, expiredBidWritten,
                           escrow, escrowGrid, escrowBuyer, escrowAmt,
                           buyerConfirmed, sellerConfirmed, settleCount,
                           lastIrsFee, disputes, bal, treasury>>

(* Accept a pending bid: seller-only, same grid, active listing, buyer funded. *)
AcceptBid(caller, g, u, p) ==
    /\ step < MaxSteps
    /\ IF /\ <<g, u, p>> \in bids
          /\ g = ListingGrid
          /\ listingStatus = "active"
          /\ escrow = "none"
          /\ caller = Seller
          /\ u # Seller
          /\ p >= MinPrice
          /\ bal[u] >= p
       THEN /\ bal' = [bal EXCEPT ![u] = @ - p]
            /\ escrow' = "held"
            /\ escrowGrid' = g
            /\ escrowBuyer' = u
            /\ escrowAmt' = p
            /\ listingStatus' = "accepted"
            /\ step' = step + 1
            /\ UNCHANGED <<tick, bids, expiredBidWritten, buyerConfirmed,
                           sellerConfirmed, settleCount, lastIrsFee, disputes, treasury>>
       ELSE /\ step' = step + 1
            /\ UNCHANGED <<tick, listingStatus, bids, expiredBidWritten,
                           escrow, escrowGrid, escrowBuyer, escrowAmt,
                           buyerConfirmed, sellerConfirmed, settleCount,
                           lastIrsFee, disputes, bal, treasury>>

(* Confirm settlement: held escrow on same grid, party matches caller DID. *)
Confirm(g, u, party) ==
    /\ step < MaxSteps
    /\ IF /\ escrow = "held"
          /\ g = escrowGrid
          /\ ((party = "buyer" /\ u = escrowBuyer) \/ (party = "seller" /\ u = Seller))
       THEN /\ buyerConfirmed' = IF party = "buyer" THEN TRUE ELSE buyerConfirmed
            /\ sellerConfirmed' = IF party = "seller" THEN TRUE ELSE sellerConfirmed
            /\ step' = step + 1
            /\ UNCHANGED <<tick, listingStatus, bids, expiredBidWritten,
                           escrow, escrowGrid, escrowBuyer, escrowAmt,
                           settleCount, lastIrsFee, disputes, bal, treasury>>
       ELSE /\ step' = step + 1
            /\ UNCHANGED <<tick, listingStatus, bids, expiredBidWritten,
                           escrow, escrowGrid, escrowBuyer, escrowAmt,
                           buyerConfirmed, sellerConfirmed, settleCount,
                           lastIrsFee, disputes, bal, treasury>>

(* Settle escrow: held, same grid, both confirmed. Credits seller + treasury atomically. *)
Settle(g) ==
    /\ step < MaxSteps
    /\ IF /\ escrow = "held"
          /\ g = escrowGrid
          /\ buyerConfirmed
          /\ sellerConfirmed
       THEN LET fee == (escrowAmt * 200) \div 10000
                payout == escrowAmt - fee
            IN /\ bal' = [bal EXCEPT ![Seller] = @ + payout]
               /\ treasury' = treasury + fee
               /\ escrow' = "settled"
               /\ listingStatus' = "settled"
               /\ settleCount' = settleCount + 1
               /\ lastIrsFee' = fee
               /\ step' = step + 1
               /\ UNCHANGED <<tick, bids, expiredBidWritten, escrowGrid,
                              escrowBuyer, escrowAmt, buyerConfirmed,
                              sellerConfirmed, disputes>>
       ELSE /\ step' = step + 1
            /\ UNCHANGED <<tick, listingStatus, bids, expiredBidWritten,
                           escrow, escrowGrid, escrowBuyer, escrowAmt,
                           buyerConfirmed, sellerConfirmed, settleCount,
                           lastIrsFee, disputes, bal, treasury>>

(* Dispute escrow: enforces P-MARKET-02 (same grid, held, buyer or seller only). *)
Dispute(g, u) ==
    /\ step < MaxSteps
    /\ IF /\ escrow = "held"
          /\ g = escrowGrid
          /\ (u = escrowBuyer \/ u = Seller)
       THEN /\ escrow' = "frozen"
            /\ disputes' = disputes \cup {<<g, u>>}
            /\ step' = step + 1
            /\ UNCHANGED <<tick, listingStatus, bids, expiredBidWritten,
                           escrowGrid, escrowBuyer, escrowAmt, buyerConfirmed,
                           sellerConfirmed, settleCount, lastIrsFee, bal, treasury>>
       ELSE /\ step' = step + 1
            /\ UNCHANGED <<tick, listingStatus, bids, expiredBidWritten,
                           escrow, escrowGrid, escrowBuyer, escrowAmt,
                           buyerConfirmed, sellerConfirmed, settleCount,
                           lastIrsFee, disputes, bal, treasury>>

(* Terminal stuttering action so TLC completes without -deadlock. *)
Done == step = MaxSteps /\ UNCHANGED vars

Next ==
    \/ AdvanceTick
    \/ \E g \in Grids, u \in Actors, p \in OfferPrices : PlaceBid(g, u, p)
    \/ \E c \in Actors, g \in Grids, u \in Actors, p \in OfferPrices : AcceptBid(c, g, u, p)
    \/ \E g \in Grids, u \in Actors, party \in {"buyer", "seller"} : Confirm(g, u, party)
    \/ \E g \in Grids : Settle(g)
    \/ \E g \in Grids, u \in Actors : Dispute(g, u)
    \/ Done

Spec == Init /\ [][Next]_vars

(* ── Invariants ──────────────────────────────────────────────────────────── *)

TypeOK ==
    /\ tick \in 1..MaxTick
    /\ step \in 0..MaxSteps
    /\ listingStatus \in {"active", "accepted", "settled"}
    /\ escrow \in {"none", "held", "frozen", "settled"}
    /\ buyerConfirmed \in BOOLEAN
    /\ sellerConfirmed \in BOOLEAN
    /\ settleCount \in Nat
    /\ treasury \in Nat

(* P-MARKET-01: Every accepted bid and escrow is >= MinPrice (50 wei), so IRS fee >= 1. *)
BidPriceFloorAndPositiveFee ==
    /\ \A b \in bids : b[3] >= MinPrice
    /\ escrow # "none" => escrowAmt >= MinPrice
    /\ settleCount > 0 => lastIrsFee >= 1

(* P-MARKET-02: Only buyer or seller on the escrow's own Grid may open a dispute. *)
DisputeAuthZAndGridScope ==
    /\ \A d \in disputes : d[1] = ListingGrid /\ (d[2] = escrowBuyer \/ d[2] = Seller)
    /\ (disputes # {}) => escrow = "frozen"

(* P-MARKET-03: No expired bids and no seller self-bids are ever recorded or accepted. *)
NoExpiredOrSelfBids ==
    /\ ~expiredBidWritten
    /\ \A b \in bids : b[1] = ListingGrid /\ b[2] # Seller
    /\ escrow # "none" => escrowBuyer # Seller

(* P-MARKET-04: At most one settlement, both parties confirmed, strict wei conservation. *)
TotalSupplyHeld ==
    bal["a1"] + bal["a2"] + bal["a3"] + treasury +
    (IF escrow \in {"held", "frozen"} THEN escrowAmt ELSE 0)

SingleSettlementAndConservation ==
    /\ settleCount <= 1
    /\ (escrow = "settled") <=> (settleCount = 1)
    /\ (settleCount = 1) => (buyerConfirmed /\ sellerConfirmed)
    /\ TotalSupplyHeld = 2 * InitialBuyerBal

=============================================================================
