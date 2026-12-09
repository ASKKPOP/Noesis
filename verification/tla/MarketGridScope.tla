--------------------------- MODULE MarketGridScope ---------------------------
(* P-SUPPLY-04 (2026-12-08): every Grid keeps its own total. Several Grids share one database; a
   marketplace escrow belongs to the Grid that accepted the bid. MarketplaceStore.confirmSettlement,
   settle and dispute find the escrow by grid_name AND listing_id, so a call told a Grid other than
   the escrow's finds nothing, is refused (escrow_not_found) and changes nothing.

   Per Grid g: buyer[g] and seller[g] (its Nous accounts), tre[g] (its civic treasury), and its
   escrow (one per Grid: amt[g], est[g], the two confirmations). Wei enters a Grid only by an
   endowment. A call is made by Grid `c` (the gridName it is told) on the escrow of Grid `e`
   (the listing it names); `last` records the latest call.

   Each call is one transaction, run atomically: TotalSupply.tla already checks that a refused or
   failing transaction changes nothing, so this spec checks only which escrow a call can reach.
   Scoped = FALSE is the code before the fix (the escrow found by listing id alone, the payout
   credited to the Grid the call was told): TLC must then report PerGridConservation violated.

   P-SUPPLY-05 (2026-12-08): the listing side. Each Grid holds one listing (lst[g]); bids[g] is
   the set of pending bid rows on it, each <<Grid it names, "old" or "new">> ("old": written
   before the fix). MarketplaceStore.placeBid writes a bid
   only when the Grid it is told holds the listing (INSERT ... SELECT ... WHERE listing_id AND
   grid_name), and acceptBid joins the listing on the bid's own Grid, so a bid row naming another
   Grid (Init seeds one on every listing, as the old placeBid could write it) is never accepted.
   accBy[g] records which Grid's call accepted listing g. BidScoped = FALSE is the code before the
   fix: TLC must then report NewBidsOwnGrid, ListingAcceptedByOwnGrid and WrongGridChangesNothing
   violated. Wei is not at stake on this side (the escrow lives in the Grid told, so each Grid's
   total still holds); a listing of one Grid being consumed by another is.

   P-SUPPLY-06 (2026-12-09): placeBid also requires the listing to be active (... AND status =
   'active'): a bid on a listing already accepted is refused (listing_not_active) and writes no
   row. BidActive = FALSE is the code before that fix: TLC must then report
   NoBidOnClosedListing violated. *)
EXTENDS Integers

CONSTANTS Grids, MaxAmt, Cap, Scoped, BidScoped, BidActive

Amts == 1..MaxAmt

VARIABLES buyer, seller, tre, amt, est, cb, cs, issued, lst, bids, accBy, last
vars == <<buyer, seller, tre, amt, est, cb, cs, issued, lst, bids, accBy, last>>
Ledger == <<buyer, seller, tre, amt, est, cb, cs, issued, lst, bids, accBy>>
Market == <<lst, bids, accBy>>

\* The bid rows written before the fix: one on each listing naming the other Grid.
Legacy(g) == {<<o, "old">> : o \in Grids \ {g}}

Init == /\ buyer = [g \in Grids |-> 0] /\ seller = [g \in Grids |-> 0] /\ tre = [g \in Grids |-> 0]
        /\ amt = [g \in Grids |-> 0] /\ est = [g \in Grids |-> "none"]
        /\ cb = [g \in Grids |-> FALSE] /\ cs = [g \in Grids |-> FALSE]
        /\ issued = [g \in Grids |-> 0]
        /\ lst = [g \in Grids |-> "active"] /\ bids = [g \in Grids |-> Legacy(g)]
        /\ accBy = [g \in Grids |-> "none"]
        /\ last = [c |-> "none", e |-> "none"]

\* The escrow a call told Grid c finds when it names Grid e's listing (status held).
Found(c, e) == est[e] = "held" /\ (Scoped => c = e)

Endow(g, x) ==
    /\ issued[g] + x <= Cap
    /\ buyer' = [buyer EXCEPT ![g] = @ + x] /\ issued' = [issued EXCEPT ![g] = @ + x]
    /\ last' = [c |-> g, e |-> g]
    /\ UNCHANGED <<seller, tre, amt, est, cb, cs, lst, bids, accBy>>

\* A refused call (escrow_not_found, listing_not_found, bid_not_found or any other refusal) rolls
\* back: nothing changes.
Refused(c, e) == /\ last' = [c |-> c, e |-> e] /\ UNCHANGED Ledger

\* placeBid told Grid c naming Grid e's listing: written (pending, carrying Grid c) only when Grid c
\* holds the listing and the listing is active; otherwise listing_not_found or listing_not_active.
BidOk(c, e) == (BidScoped => c = e) /\ (BidActive => lst[e] = "active")
PlaceBid(c, e) ==
    \/ BidOk(c, e) /\ bids' = [bids EXCEPT ![e] = @ \cup {<<c, "new">>}] /\ last' = [c |-> c, e |-> e]
       /\ UNCHANGED <<buyer, seller, tre, amt, est, cb, cs, issued, lst, accBy>>
    \/ ~BidOk(c, e) /\ Refused(c, e)

\* acceptBid told Grid c (the bid's Grid) on Grid e's listing: the bid and the listing are found
\* together only when both are Grid c's; the buyer of Grid c pays x into Grid c's escrow and the
\* listing is accepted. Otherwise bid_not_found (or another refusal) and nothing changes.
HasBid(c, e) == \E k \in {"old", "new"} : <<c, k>> \in bids[e]
AcceptOk(c, e, x) == HasBid(c, e) /\ (BidScoped => c = e) /\ lst[e] = "active" /\ est[c] = "none" /\ buyer[c] >= x
Accept(c, e, x) ==
    \/ /\ AcceptOk(c, e, x)
       /\ buyer' = [buyer EXCEPT ![c] = @ - x] /\ amt' = [amt EXCEPT ![c] = x] /\ est' = [est EXCEPT ![c] = "held"]
       /\ lst' = [lst EXCEPT ![e] = "accepted"] /\ bids' = [bids EXCEPT ![e] = {b \in @ : b[1] # c}] /\ accBy' = [accBy EXCEPT ![e] = c]
       /\ last' = [c |-> c, e |-> e]
       /\ UNCHANGED <<seller, tre, cb, cs, issued>>
    \/ ~AcceptOk(c, e, x) /\ Refused(c, e)

ConfirmBuyer(c, e) ==
    \/ Found(c, e) /\ cb' = [cb EXCEPT ![e] = TRUE] /\ last' = [c |-> c, e |-> e]
       /\ UNCHANGED <<buyer, seller, tre, amt, est, cs, issued, lst, bids, accBy>>
    \/ ~Found(c, e) /\ Refused(c, e)
ConfirmSeller(c, e) ==
    \/ Found(c, e) /\ cs' = [cs EXCEPT ![e] = TRUE] /\ last' = [c |-> c, e |-> e]
       /\ UNCHANGED <<buyer, seller, tre, amt, est, cb, issued, lst, bids, accBy>>
    \/ ~Found(c, e) /\ Refused(c, e)

\* settle: both confirmed; the seller gets amount - fee and the treasury the fee, in the Grid the
\* call was told (gridName), and the escrow is settled. A payout of 0 throws (invalid_amount).
Settle(c, e, fee) ==
    \/ /\ Found(c, e) /\ cb[e] /\ cs[e] /\ fee < amt[e]
       /\ seller' = [seller EXCEPT ![c] = @ + (amt[e] - fee)] /\ tre' = [tre EXCEPT ![c] = @ + fee]
       /\ est' = [est EXCEPT ![e] = "settled"] /\ last' = [c |-> c, e |-> e]
       /\ UNCHANGED <<buyer, amt, cb, cs, issued, lst, bids, accBy>>
    \/ ~(Found(c, e) /\ cb[e] /\ cs[e] /\ fee < amt[e]) /\ Refused(c, e)

\* dispute (and the settlement timeout's auto-dispute): freezes, moves nothing.
Dispute(c, e) ==
    \/ Found(c, e) /\ est' = [est EXCEPT ![e] = "frozen"] /\ last' = [c |-> c, e |-> e]
       /\ UNCHANGED <<buyer, seller, tre, amt, cb, cs, issued, lst, bids, accBy>>
    \/ ~Found(c, e) /\ Refused(c, e)

Next == \/ \E g \in Grids, x \in Amts : Endow(g, x)
        \/ \E c, e \in Grids : PlaceBid(c, e) \/ \E x \in Amts : Accept(c, e, x)
        \/ \E c, e \in Grids : ConfirmBuyer(c, e) \/ ConfirmSeller(c, e) \/ Dispute(c, e)
        \/ \E c, e \in Grids, fee \in 0..MaxAmt : Settle(c, e, fee)

Spec == Init /\ [][Next]_vars

Held(g) == buyer[g] + seller[g] + tre[g] + (IF est[g] \in {"held", "frozen"} THEN amt[g] ELSE 0)

TypeOK == /\ \A g \in Grids : buyer[g] \in Nat /\ seller[g] \in Nat /\ tre[g] \in Nat /\ amt[g] \in Nat
          /\ \A g \in Grids : est[g] \in {"none", "held", "frozen", "settled"}
          /\ \A g \in Grids : lst[g] \in {"active", "accepted"} /\ bids[g] \subseteq Grids \X {"old", "new"} /\ accBy[g] \in Grids \cup {"none"}

\* P-SUPPLY-04: each Grid holds exactly the wei issued into it.
PerGridConservation == \A g \in Grids : Held(g) = issued[g]

\* P-SUPPLY-04, P-SUPPLY-05: a call told another Grid's name changes nothing (no balance, escrow,
\* listing or bid row).
WrongGridChangesNothing == [][last'.c # last'.e => UNCHANGED Ledger]_vars

\* P-SUPPLY-05: every bid written names its listing's own Grid (beyond the rows seeded before the fix).
NewBidsOwnGrid == \A g \in Grids : \A b \in bids[g] : b[2] = "new" => b[1] = g
\* P-SUPPLY-05: a listing is accepted only by a call told its own Grid; a cross-Grid bid row never is.
ListingAcceptedByOwnGrid == \A g \in Grids : lst[g] = "accepted" => accBy[g] = g
\* P-SUPPLY-06: no step writes a bid row on a listing that is no longer active.
NoBidOnClosedListing == [][\A g \in Grids : lst[g] # "active" => bids'[g] \subseteq bids[g]]_vars
=============================================================================
