----------------------------- MODULE LocalTools -----------------------------
(* P-CHATTOOLS-01..02.
   The list of tools (GET /local/tools, D-MIND-16), 2026-12-04.
   brain/src/noesis_brain/rpc/handler.py   local_tools, local_chat (_chat_grid_tools)
   brain-rs/server/src/brain.rs            local_tools, chat_turn_with (chat_grid_tools)
   The list and a chat turn read the Grid's catalog through one cache: it is fetched when there is
   none yet or it is old, and a read that fails keeps what there was.
   P-CHATTOOLS-01: while the Grid and the cache's age stand still, a chat turn offers what was listed.
   P-CHATTOOLS-02: listing changes nothing the Nous keeps and asks no model. *)
EXTENDS Integers

CONSTANTS Own, GridNames, MaxSteps

Down == {"down"}
None == {"none"}
Catalogs == SUBSET GridNames

VARIABLES grid, cache, old, listed, offered, still, kept, asked, last, steps

vars == <<grid, cache, old, listed, offered, still, kept, asked, last, steps>>

Due == (cache = None \/ old) /\ grid # Down
Read == IF Due THEN grid ELSE cache
Offer(c) == Own \cup (IF c = None THEN {} ELSE c \ Own)

Init ==
    /\ grid \in Catalogs \cup {Down} /\ cache = None /\ old = FALSE /\ listed = None /\ offered = None
    /\ still = FALSE /\ kept = 0 /\ asked = 0 /\ last = "start" /\ steps = 0

Fetched == cache' = Read /\ old' = (old /\ ~Due)

List ==
    /\ Fetched /\ listed' = Offer(Read) /\ offered' = None /\ still' = TRUE /\ last' = "list"
    /\ UNCHANGED <<grid, kept, asked>>

Chat ==
    /\ Fetched /\ offered' = Offer(Read) /\ asked' = asked + 1 /\ kept' = kept + 1 /\ last' = "chat"
    /\ UNCHANGED <<grid, listed, still>>

GridChanges ==
    /\ \E g \in Catalogs \cup {Down} : grid' = g
    /\ still' = FALSE /\ last' = "grid" /\ UNCHANGED <<cache, old, listed, offered, kept, asked>>

Ages ==
    /\ old' = TRUE /\ still' = FALSE /\ last' = "age"
    /\ UNCHANGED <<grid, cache, listed, offered, kept, asked>>

Next == steps < MaxSteps /\ steps' = steps + 1 /\ (List \/ Chat \/ GridChanges \/ Ages)
Spec == Init /\ [][Next]_vars

\* P-CHATTOOLS-01
ChatOffersTheList == (still /\ offered # None) => offered = listed
\* P-CHATTOOLS-02
ListingKeepsEverything == [][last' = "list" => UNCHANGED <<kept, asked, grid>>]_vars
=============================================================================
