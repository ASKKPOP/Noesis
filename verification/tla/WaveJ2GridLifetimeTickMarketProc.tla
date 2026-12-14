---------------- MODULE WaveJ2GridLifetimeTickMarketProc ----------------
(*
 * Wave-J2 — Grid lifetime tick for procurement & marketplace, expired-listing accept guard,
 * procurement bid caps. TLA+ model of the design (not the code: the property test runs the code).
 *
 * The clock restarts from 0 on every boot (`boot`); the lifetime tick is the ticks of every
 * earlier boot (`before`, ticksRecorded of the restored chain) plus the boot tick. A restart
 * folds the boot tick into `before` and sets `boot` back to 0, so the lifetime tick continues.
 *
 * Properties modeled (IDs as in verification/PROPERTIES.md):
 *   - P-LIFETICK-01: procurement deadlines and created ticks are lifetime ticks; placeBid,
 *                    takeAtBudget and the reopen-on-fail compare against the lifetime tick, so
 *                    no bid, take (treasury -> labor_escrow) or reopen happens after a notice's
 *                    deadline, across any number of restarts; treasury + escrow is conserved.
 *   - P-LIFETICK-02: marketplace created/expires/placed/accepted ticks are lifetime ticks; bids
 *                    are refused once the listing has expired; checkSettlementTimeouts (run with
 *                    every clock tick) compares accepted_at_tick + timeout with the lifetime tick,
 *                    so a held escrow never outlives its timeout because of a restart.
 *   - P-MKTACCEPT-01: acceptBid refuses an expired listing (lifetime tick >= expires_at_tick)
 *                    under the row lock, so the buyer is never debited for an expired listing;
 *                    buyer + escrow + seller wei is conserved.
 *   - P-PROCBID-02:  at most one 'submitted' bid per (notice, bidder), checked under the notice
 *                    lock; every stored artifact_spec has length <= MaxSpec.
 *
 * Action names follow the code operations: ClockTick (launcher clock + the settlement-timeout
 * sweep), Restart (a Grid restart), IssueNotice (onProcurementBillEnacted / foundBase),
 * PlaceBid / TakeAtBudget / InspectFail (ProcurementStore), CreateListing / PlaceMarketBid /
 * AcceptBid / Settle (MarketplaceStore).
 *)

EXTENDS Naturals, FiniteSets

CONSTANTS
    MaxBoot,        \* largest clock tick within one boot
    MaxRestarts,    \* number of restarts explored
    Bidders,        \* bidder Civic-DIDs
    MaxSpec,        \* MAX_ARTIFACT_SPEC_CHARS (scaled down)
    MaxOffset,      \* largest deadline_offset_ticks
    MaxExpiry,      \* largest expires_in_ticks
    Timeout,        \* market_settlement_timeout_ticks
    Budget,         \* a notice's budget_wei
    TreasuryInit,   \* civic treasury at start
    Price,          \* the bid's offer_price_wei
    BuyerInit       \* the buyer's balance at start

VARIABLES
    before, boot, restarts,
    \* procurement
    nStatus, nDeadline, procBids, specOk, treasury, laborEscrow, lateProcMove,
    \* marketplace
    lStatus, lExpires, mBid, buyer, mEscrow, seller, escStatus, accAt, lateMktMove

vars == <<before, boot, restarts,
          nStatus, nDeadline, procBids, specOk, treasury, laborEscrow, lateProcMove,
          lStatus, lExpires, mBid, buyer, mEscrow, seller, escStatus, accAt, lateMktMove>>

\* The lifetime tick (grid/src/util/lifetime-tick.ts lifetimeTick).
Life == before + boot

MaxLife == (MaxRestarts + 1) * MaxBoot
SpecLens == 1..(MaxSpec + 1)

TypeOK ==
    /\ before \in 0..MaxLife /\ boot \in 0..MaxBoot /\ restarts \in 0..MaxRestarts
    /\ nStatus \in {"none", "open", "awarded", "cancelled"}
    /\ nDeadline \in 0..(MaxLife + MaxOffset)
    /\ procBids \in [Bidders -> 0..2]
    /\ specOk \in BOOLEAN
    /\ treasury \in 0..TreasuryInit /\ laborEscrow \in 0..TreasuryInit
    /\ lateProcMove \in BOOLEAN
    /\ lStatus \in {"none", "active", "accepted"}
    /\ lExpires \in 0..(MaxLife + MaxExpiry)
    /\ mBid \in {"none", "pending", "accepted"}
    /\ buyer \in 0..BuyerInit /\ mEscrow \in 0..BuyerInit /\ seller \in 0..BuyerInit
    /\ escStatus \in {"none", "held", "frozen", "settled"}
    /\ accAt \in 0..MaxLife
    /\ lateMktMove \in BOOLEAN

Init ==
    /\ before = 0 /\ boot = 0 /\ restarts = 0
    /\ nStatus = "none" /\ nDeadline = 0
    /\ procBids = [b \in Bidders |-> 0]
    /\ specOk = TRUE
    /\ treasury = TreasuryInit /\ laborEscrow = 0
    /\ lateProcMove = FALSE
    /\ lStatus = "none" /\ lExpires = 0 /\ mBid = "none"
    /\ buyer = BuyerInit /\ mEscrow = 0 /\ seller = 0
    /\ escStatus = "none" /\ accAt = 0
    /\ lateMktMove = FALSE

\* checkSettlementTimeouts at lifetime tick `t` (settlement-timeout.ts + listExpiredEscrows):
\* a held escrow with accepted_at_tick + timeout < t is frozen (no refund: WR-03).
SweepStatus(t) == IF escStatus = "held" /\ accAt + Timeout < t THEN "frozen" ELSE escStatus

\* The clock ticks; the 1-second settlement sweep runs with it (launcher.ts lifetimeTick).
ClockTick ==
    /\ boot < MaxBoot
    /\ boot' = boot + 1
    /\ escStatus' = SweepStatus(before + boot + 1)
    /\ UNCHANGED <<before, restarts, nStatus, nDeadline, procBids, specOk, treasury, laborEscrow,
                   lateProcMove, lStatus, lExpires, mBid, buyer, mEscrow, seller, accAt, lateMktMove>>

\* A Grid restart: the clock starts again from 0; ticksBeforeStart grows by the ticks run.
\* The sweep runs again right after the start, at the same lifetime tick.
Restart ==
    /\ restarts < MaxRestarts
    /\ before' = before + boot
    /\ boot' = 0
    /\ restarts' = restarts + 1
    /\ escStatus' = SweepStatus(before + boot)
    /\ UNCHANGED <<nStatus, nDeadline, procBids, specOk, treasury, laborEscrow, lateProcMove,
                   lStatus, lExpires, mBid, buyer, mEscrow, seller, accAt, lateMktMove>>

\* onProcurementBillEnacted / foundBase: deadline_tick = lifetime tick + offset.
IssueNotice(off) ==
    /\ nStatus = "none"
    /\ nStatus' = "open"
    /\ nDeadline' = Life + off
    /\ UNCHANGED <<before, boot, restarts, procBids, specOk, treasury, laborEscrow, lateProcMove,
                   lStatus, lExpires, mBid, buyer, mEscrow, seller, escStatus, accAt, lateMktMove>>

\* ProcurementStore.placeBid: open, not past the deadline (lifetime), no live bid by this bidder
\* (under the notice's FOR UPDATE lock), artifact_spec <= MaxSpec. Refusals change nothing.
PlaceBid(b, len) ==
    /\ nStatus = "open"
    /\ Life <= nDeadline
    /\ procBids[b] = 0
    /\ len <= MaxSpec
    /\ procBids' = [procBids EXCEPT ![b] = @ + 1]
    /\ specOk' = (specOk /\ len <= MaxSpec)
    /\ lateProcMove' = (lateProcMove \/ Life > nDeadline)
    /\ UNCHANGED <<before, boot, restarts, nStatus, nDeadline, treasury, laborEscrow,
                   lStatus, lExpires, mBid, buyer, mEscrow, seller, escStatus, accAt, lateMktMove>>

\* ProcurementStore.takeAtBudget: the treasury moves the budget into labor_escrow, only before
\* the deadline (lifetime).
TakeAtBudget ==
    /\ nStatus = "open"
    /\ Life <= nDeadline
    /\ treasury >= Budget
    /\ treasury' = treasury - Budget
    /\ laborEscrow' = laborEscrow + Budget
    /\ nStatus' = "awarded"
    /\ lateProcMove' = (lateProcMove \/ Life > nDeadline)
    /\ UNCHANGED <<before, boot, restarts, nDeadline, procBids, specOk,
                   lStatus, lExpires, mBid, buyer, mEscrow, seller, escStatus, accAt, lateMktMove>>

\* ProcurementStore.inspect (fail): the escrow is released (modelled back to the treasury), and
\* the job reopens only while lifetime tick <= deadline; otherwise it is cancelled.
InspectFail ==
    /\ nStatus = "awarded"
    /\ treasury' = treasury + laborEscrow
    /\ laborEscrow' = 0
    /\ nStatus' = IF Life <= nDeadline THEN "open" ELSE "cancelled"
    /\ lateProcMove' = (lateProcMove \/ (nStatus' = "open" /\ Life > nDeadline))
    /\ UNCHANGED <<before, boot, restarts, nDeadline, procBids, specOk,
                   lStatus, lExpires, mBid, buyer, mEscrow, seller, escStatus, accAt, lateMktMove>>

\* MarketplaceStore.createListing (market.ts): created/expires are lifetime ticks.
CreateListing(e) ==
    /\ lStatus = "none"
    /\ lStatus' = "active"
    /\ lExpires' = Life + e
    /\ UNCHANGED <<before, boot, restarts, nStatus, nDeadline, procBids, specOk, treasury,
                   laborEscrow, lateProcMove, mBid, buyer, mEscrow, seller, escStatus, accAt, lateMktMove>>

\* MarketplaceStore.placeBid: only while expires_at_tick > lifetime tick.
PlaceMarketBid ==
    /\ lStatus = "active" /\ mBid = "none"
    /\ lExpires > Life
    /\ mBid' = "pending"
    /\ lateMktMove' = (lateMktMove \/ lExpires <= Life)
    /\ UNCHANGED <<before, boot, restarts, nStatus, nDeadline, procBids, specOk, treasury,
                   laborEscrow, lateProcMove, lStatus, lExpires, buyer, mEscrow, seller, escStatus, accAt>>

\* MarketplaceStore.acceptBid: under the row lock, refuse an expired listing (P-MKTACCEPT-01),
\* then debit the buyer into escrow at accepted_at_tick = lifetime tick.
AcceptBid ==
    /\ lStatus = "active" /\ mBid = "pending"
    /\ lExpires > Life
    /\ buyer >= Price
    /\ buyer' = buyer - Price
    /\ mEscrow' = mEscrow + Price
    /\ escStatus' = "held"
    /\ accAt' = Life
    /\ lStatus' = "accepted" /\ mBid' = "accepted"
    /\ lateMktMove' = (lateMktMove \/ lExpires <= Life)
    /\ UNCHANGED <<before, boot, restarts, nStatus, nDeadline, procBids, specOk, treasury,
                   laborEscrow, lateProcMove, lExpires, seller>>

\* MarketplaceStore.settle: both parties confirmed; the escrow goes to the seller.
Settle ==
    /\ escStatus = "held"
    /\ escStatus' = "settled"
    /\ seller' = seller + mEscrow
    /\ mEscrow' = 0
    /\ UNCHANGED <<before, boot, restarts, nStatus, nDeadline, procBids, specOk, treasury,
                   laborEscrow, lateProcMove, lStatus, lExpires, mBid, buyer, accAt, lateMktMove>>

Done ==
    /\ boot = MaxBoot /\ restarts = MaxRestarts
    /\ UNCHANGED vars

Next ==
    \/ ClockTick
    \/ Restart
    \/ \E off \in 0..MaxOffset : IssueNotice(off)
    \/ \E b \in Bidders, len \in SpecLens : PlaceBid(b, len)
    \/ TakeAtBudget
    \/ InspectFail
    \/ \E e \in 1..MaxExpiry : CreateListing(e)
    \/ PlaceMarketBid
    \/ AcceptBid
    \/ Settle
    \/ Done

Spec == Init /\ [][Next]_vars

---------------------------------------------------------------------------
\* P-LIFETICK-01: no bid, take or reopen after the deadline (lifetime), across restarts;
\* the treasury's wei is conserved between the treasury and labor_escrow.
InvLifeTick01 ==
    /\ ~lateProcMove
    /\ treasury + laborEscrow = TreasuryInit

\* P-LIFETICK-02: no market bid on an expired listing; a held escrow never outlives its
\* timeout (lifetime), however often the Grid restarts.
InvLifeTick02 ==
    /\ ~lateMktMove
    /\ escStatus = "held" => Life <= accAt + Timeout

\* P-MKTACCEPT-01: an accepted listing was accepted before it expired; the buyer is debited only
\* into escrow; buyer + escrow + seller is conserved.
InvMktAccept01 ==
    /\ escStatus # "none" => accAt < lExpires
    /\ buyer + mEscrow + seller = BuyerInit

\* P-PROCBID-02: one live bid per bidder; every stored spec is within the cap.
InvProcBid02 ==
    /\ \A b \in Bidders : procBids[b] <= 1
    /\ specOk

=============================================================================
