---------------------------- MODULE NousSponsor ----------------------------
(* Join-a-Grid S2 — Type A Nous Sponsorship Ownership Integrity (P-SPONSOR-01..04).
   grid/src/economy/nous-sponsor-store.ts
   grid/src/api/routes/portal-join-grid.ts
   grid/src/db/schema.ts (migration v113: UNIQUE KEY uq_nous_sponsors_grid_nous)

   P-SPONSOR-01: At most one human sponsors any (grid, nous) pair at any time.
   P-SPONSOR-02: A cross-human claim on an already-sponsored (grid, nous) is rejected
                 (nous_already_claimed / HTTP 409) and preserves the existing owner.
   P-SPONSOR-03: Re-claiming by the current owner is idempotent and preserves ownership.
   P-SPONSOR-04: Only the current owner can release ownership; after release, a new
                 human can claim (grid, nous) cleanly. *)
EXTENDS Naturals, FiniteSets

CONSTANTS Grids, Humans, Nous, MaxSteps

VARIABLES rows, lastOutcome, lastGrid, lastHuman, lastNous, prevOwner, step

vars == <<rows, lastOutcome, lastGrid, lastHuman, lastNous, prevOwner, step>>

OwnersOf(g, n) == { h \in Humans : <<g, h, n>> \in rows }

Init ==
    /\ rows = {}
    /\ lastOutcome = "init"
    /\ lastGrid = "none"
    /\ lastHuman = "none"
    /\ lastNous = "none"
    /\ prevOwner = "none"
    /\ step = 0

Claim(g, h, n) ==
    /\ step < MaxSteps
    /\ LET owners == OwnersOf(g, n) IN
        IF owners = {} THEN
            /\ rows' = rows \cup {<<g, h, n>>}
            /\ lastOutcome' = "claimed"
            /\ prevOwner' = "none"
        ELSE IF h \in owners THEN
            /\ rows' = rows
            /\ lastOutcome' = "idempotent"
            /\ prevOwner' = h
        ELSE
            /\ rows' = rows
            /\ lastOutcome' = "rejected_409"
            /\ prevOwner' = CHOOSE o \in owners : TRUE
    /\ lastGrid' = g
    /\ lastHuman' = h
    /\ lastNous' = n
    /\ step' = step + 1

Release(g, h, n) ==
    /\ step < MaxSteps
    /\ LET owners == OwnersOf(g, n) IN
        IF <<g, h, n>> \in rows THEN
            /\ rows' = rows \ {<<g, h, n>>}
            /\ lastOutcome' = "released"
            /\ prevOwner' = h
        ELSE
            /\ rows' = rows
            /\ lastOutcome' = "release_noop"
            /\ prevOwner' = IF owners = {} THEN "none" ELSE CHOOSE o \in owners : TRUE
    /\ lastGrid' = g
    /\ lastHuman' = h
    /\ lastNous' = n
    /\ step' = step + 1

Done ==
    /\ step = MaxSteps
    /\ UNCHANGED vars

Next ==
    \/ (\E g \in Grids, h \in Humans, n \in Nous : Claim(g, h, n) \/ Release(g, h, n))
    \/ Done

Spec == Init /\ [][Next]_vars

TypeOK ==
    /\ rows \subseteq (Grids \X Humans \X Nous)
    /\ lastOutcome \in {"init", "claimed", "idempotent", "rejected_409", "released", "release_noop"}
    /\ lastGrid \in Grids \cup {"none"}
    /\ lastHuman \in Humans \cup {"none"}
    /\ lastNous \in Nous \cup {"none"}
    /\ prevOwner \in Humans \cup {"none"}
    /\ step \in 0..MaxSteps

\* P-SPONSOR-01: Single owner per (grid, nous)
SingleOwnerPerGridNous ==
    \A g \in Grids, n \in Nous : Cardinality(OwnersOf(g, n)) <= 1

\* P-SPONSOR-02: Cross-human hijack is rejected and preserves the existing owner
HijackRejectedPreservesOwner ==
    lastOutcome = "rejected_409" =>
        /\ prevOwner \in Humans
        /\ prevOwner # lastHuman
        /\ <<lastGrid, prevOwner, lastNous>> \in rows
        /\ <<lastGrid, lastHuman, lastNous>> \notin rows

\* P-SPONSOR-03: Idempotent self-claim preserves owner without duplicating rows
IdempotentSelfClaimPreservesOwner ==
    lastOutcome = "idempotent" =>
        /\ prevOwner = lastHuman
        /\ <<lastGrid, lastHuman, lastNous>> \in rows
        /\ Cardinality(OwnersOf(lastGrid, lastNous)) = 1

\* P-SPONSOR-04: Release clears only the current owner; non-owner release is a no-op;
\* fresh claim on an unclaimed (grid, nous) seats the claiming human as sole owner
ReleaseAndReclaimSafe ==
    /\ (lastOutcome = "released" =>
            /\ prevOwner = lastHuman
            /\ OwnersOf(lastGrid, lastNous) = {})
    /\ (lastOutcome = "release_noop" =>
            (prevOwner # "none" => <<lastGrid, prevOwner, lastNous>> \in rows))
    /\ (lastOutcome = "claimed" =>
            /\ prevOwner = "none"
            /\ OwnersOf(lastGrid, lastNous) = {lastHuman})

=============================================================================
