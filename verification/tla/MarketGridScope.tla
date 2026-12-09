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
   credited to the Grid the call was told): TLC must then report PerGridConservation violated. *)
EXTENDS Integers

CONSTANTS Grids, MaxAmt, Cap, Scoped

Amts == 1..MaxAmt

VARIABLES buyer, seller, tre, amt, est, cb, cs, issued, last
vars == <<buyer, seller, tre, amt, est, cb, cs, issued, last>>
Ledger == <<buyer, seller, tre, amt, est, cb, cs, issued>>

Init == /\ buyer = [g \in Grids |-> 0] /\ seller = [g \in Grids |-> 0] /\ tre = [g \in Grids |-> 0]
        /\ amt = [g \in Grids |-> 0] /\ est = [g \in Grids |-> "none"]
        /\ cb = [g \in Grids |-> FALSE] /\ cs = [g \in Grids |-> FALSE]
        /\ issued = [g \in Grids |-> 0]
        /\ last = [c |-> "none", e |-> "none"]

\* The escrow a call told Grid c finds when it names Grid e's listing (status held).
Found(c, e) == est[e] = "held" /\ (Scoped => c = e)

Endow(g, x) ==
    /\ issued[g] + x <= Cap
    /\ buyer' = [buyer EXCEPT ![g] = @ + x] /\ issued' = [issued EXCEPT ![g] = @ + x]
    /\ last' = [c |-> g, e |-> g]
    /\ UNCHANGED <<seller, tre, amt, est, cb, cs>>

\* acceptBid, in the escrow's own Grid (the bid carries it).
Accept(g, x) ==
    /\ est[g] = "none" /\ buyer[g] >= x
    /\ buyer' = [buyer EXCEPT ![g] = @ - x] /\ amt' = [amt EXCEPT ![g] = x] /\ est' = [est EXCEPT ![g] = "held"]
    /\ last' = [c |-> g, e |-> g]
    /\ UNCHANGED <<seller, tre, cb, cs, issued>>

\* A refused call (escrow_not_found or any other refusal) rolls back: nothing changes.
Refused(c, e) == /\ last' = [c |-> c, e |-> e] /\ UNCHANGED Ledger

ConfirmBuyer(c, e) ==
    \/ Found(c, e) /\ cb' = [cb EXCEPT ![e] = TRUE] /\ last' = [c |-> c, e |-> e]
       /\ UNCHANGED <<buyer, seller, tre, amt, est, cs, issued>>
    \/ ~Found(c, e) /\ Refused(c, e)
ConfirmSeller(c, e) ==
    \/ Found(c, e) /\ cs' = [cs EXCEPT ![e] = TRUE] /\ last' = [c |-> c, e |-> e]
       /\ UNCHANGED <<buyer, seller, tre, amt, est, cb, issued>>
    \/ ~Found(c, e) /\ Refused(c, e)

\* settle: both confirmed; the seller gets amount - fee and the treasury the fee, in the Grid the
\* call was told (gridName), and the escrow is settled. A payout of 0 throws (invalid_amount).
Settle(c, e, fee) ==
    \/ /\ Found(c, e) /\ cb[e] /\ cs[e] /\ fee < amt[e]
       /\ seller' = [seller EXCEPT ![c] = @ + (amt[e] - fee)] /\ tre' = [tre EXCEPT ![c] = @ + fee]
       /\ est' = [est EXCEPT ![e] = "settled"] /\ last' = [c |-> c, e |-> e]
       /\ UNCHANGED <<buyer, amt, cb, cs, issued>>
    \/ ~(Found(c, e) /\ cb[e] /\ cs[e] /\ fee < amt[e]) /\ Refused(c, e)

\* dispute (and the settlement timeout's auto-dispute): freezes, moves nothing.
Dispute(c, e) ==
    \/ Found(c, e) /\ est' = [est EXCEPT ![e] = "frozen"] /\ last' = [c |-> c, e |-> e]
       /\ UNCHANGED <<buyer, seller, tre, amt, cb, cs, issued>>
    \/ ~Found(c, e) /\ Refused(c, e)

Next == \/ \E g \in Grids, x \in Amts : Endow(g, x) \/ Accept(g, x)
        \/ \E c, e \in Grids : ConfirmBuyer(c, e) \/ ConfirmSeller(c, e) \/ Dispute(c, e)
        \/ \E c, e \in Grids, fee \in 0..MaxAmt : Settle(c, e, fee)

Spec == Init /\ [][Next]_vars

Held(g) == buyer[g] + seller[g] + tre[g] + (IF est[g] \in {"held", "frozen"} THEN amt[g] ELSE 0)

TypeOK == /\ \A g \in Grids : buyer[g] \in Nat /\ seller[g] \in Nat /\ tre[g] \in Nat /\ amt[g] \in Nat
          /\ \A g \in Grids : est[g] \in {"none", "held", "frozen", "settled"}

\* P-SUPPLY-04: each Grid holds exactly the wei issued into it.
PerGridConservation == \A g \in Grids : Held(g) = issued[g]

\* P-SUPPLY-04: a call told another Grid's name changes nothing.
WrongGridChangesNothing == [][last'.c # last'.e => UNCHANGED Ledger]_vars
=============================================================================
