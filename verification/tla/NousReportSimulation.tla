------------------------ MODULE NousReportSimulation ------------------------
EXTENDS Naturals

CONSTANTS Grids, CardIds, MaxVersion
VARIABLES current, previous, lastReceipt, received
vars == <<current, previous, lastReceipt, received>>

Cards == [grid : Grids, id : CardIds, version : 0..MaxVersion]

Accepts(card, receipt) ==
    /\ receipt.grid = card.grid
    /\ receipt.id = card.id
    /\ receipt.version = card.version + 1

ApplyReceipt(card, receipt) ==
    IF Accepts(card, receipt) THEN [card EXCEPT !.version = receipt.version]
    ELSE card

Init ==
    /\ current \in Cards
    /\ current.version = 0
    /\ previous = current
    /\ lastReceipt = current
    /\ received = FALSE

Receive(receipt) ==
    /\ current' = ApplyReceipt(current, receipt)
    /\ previous' = current
    /\ lastReceipt' = receipt
    /\ received' = TRUE

Next == \E receipt \in Cards : Receive(receipt)
Spec == Init /\ [][Next]_vars

TypeOK == /\ current \in Cards /\ previous \in Cards
          /\ lastReceipt \in Cards /\ received \in BOOLEAN

\* P-REPORTSIM-01: a receipt for a different grid, card, or version cannot move this card.
OnlyExactReceiptAdvances ==
    (received /\ current # previous) =>
        /\ lastReceipt.grid = previous.grid
        /\ lastReceipt.id = previous.id
        /\ lastReceipt.version = previous.version + 1

\* P-REPORTSIM-02: exact receipts advance once, all other receipts leave the card unchanged.
ReceiptConservesState ==
    received =>
        IF /\ lastReceipt.grid = previous.grid
           /\ lastReceipt.id = previous.id
           /\ lastReceipt.version = previous.version + 1
        THEN /\ current.grid = previous.grid
             /\ current.id = previous.id
             /\ current.version = previous.version + 1
        ELSE current = previous

ReplayIsStable == received => ApplyReceipt(current, lastReceipt) = current
=============================================================================
