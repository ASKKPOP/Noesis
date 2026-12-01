------------------------------ MODULE OpenDeck ------------------------------
(* Opening deck 2 by Genesis Polis law (grid/src/civic/founding-law.ts deckParcels, wired from the
   enacted bill {action:'open_deck', deck} in ring-expansion.ts / main.ts). Some deck-2 rooms may
   already be land (opened earlier by another law), and land is bought between enactments.
   P-DECK-01: after an enactment every deck-2 room is land, and nothing else was added.
   P-DECK-03: an enactment never changes land that exists (its owner, its structure), and a second
              enactment opens nothing. *)
EXTENDS Naturals, FiniteSets

CONSTANTS Rooms, Owners, Homes        \* Homes \subseteq Rooms: sold empty
NONE == "none"

VARIABLES land, owner, built, enacted

vars == <<land, owner, built, enacted>>

TypeOK ==
    /\ land \subseteq Rooms
    /\ owner \in [Rooms -> Owners \cup {NONE}]
    /\ built \in [Rooms -> BOOLEAN]
    /\ enacted \in 0..2

Init ==
    /\ land \in SUBSET Rooms                \* any part opened before (another law)
    /\ owner = [r \in Rooms |-> NONE]
    /\ built \in [Rooms -> BOOLEAN]
    /\ enacted = 0

\* deckParcels: one parcel per room not yet land, unowned, built unless a home
Enact ==
    /\ enacted < 2
    /\ land' = Rooms
    /\ owner' = owner
    /\ built' = [r \in Rooms |-> IF r \in land THEN built[r] ELSE r \notin Homes]
    /\ enacted' = enacted + 1

Buy(r, o) ==
    /\ r \in land /\ owner[r] = NONE
    /\ owner' = [owner EXCEPT ![r] = o]
    /\ UNCHANGED <<land, built, enacted>>

\* Nothing more to do (all bought, enacted twice): the Grid simply goes on.
Done == UNCHANGED vars

Next == Enact \/ (\E r \in Rooms, o \in Owners : Buy(r, o)) \/ Done

Spec == Init /\ [][Next]_vars

\* P-DECK-01
AllOpenAfterLaw == enacted > 0 => land = Rooms
OnlyRooms == land \subseteq Rooms
\* P-DECK-02 (as opened): a home the law opened is empty
\* P-DECK-03: an enactment keeps every existing parcel's owner and structure; a second adds no land
EnactKeepsLand == [][Enact => \A r \in land : owner'[r] = owner[r] /\ built'[r] = built[r]]_vars
SecondOpensNothing == [][(Enact /\ enacted > 0) => land' = land]_vars
=============================================================================
