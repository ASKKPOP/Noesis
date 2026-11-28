------------------------------ MODULE GridMap ------------------------------
(***************************************************************************)
(* Model of the Grid Station View's state as browser messages arrive.      *)
(*                                                                         *)
(*   dashboard/src/components/worldmap/grid-model.ts   applyViewerEvent    *)
(*   dashboard/src/components/worldmap/GridStationModel.tsx  (listener)    *)
(*                                                                         *)
(*   Recv(o, v, m)  a message event arrives: from origin o (the page's own  *)
(*                  or another), from the embedded viewer window or not     *)
(*                  (v), carrying m. m is any viewer message for any Grid   *)
(*                  and any parcel list, or junk. Any page, frame or        *)
(*                  extension can post, in any order, any number of times.  *)
(*                                                                         *)
(* P-GRIDMAP-01  only a well-formed viewer message, from the viewer window  *)
(*               on the page's own origin, changes the state (OnlyViewer).  *)
(* P-GRIDMAP-02  the parcel shown is none or one the viewer listed for the  *)
(*               Grid of its last ready (InsideListed, NoGridNoInside).     *)
(*                                                                         *)
(* How a message is parsed is the pure function's business (Lean and the  *)
(* property tests); here a message is already parsed or it is Junk.       *)
(***************************************************************************)
EXTENDS FiniteSets

CONSTANTS Grids, Parcels, Origins, Own, Null, Junk

ASSUME Own \in Origins

Ready(g, P) == [type |-> "ready", grid |-> g, parcels |-> P]
State(g, i) == [type |-> "state", grid |-> g, inside |-> i]
Err == [type |-> "error"]

Msgs ==
    {Ready(g, P) : g \in Grids, P \in SUBSET Parcels}
    \cup {State(g, i) : g \in Grids, i \in Parcels \cup {Null}}
    \cup {Err, Junk}

VARIABLES
    grid,     \* the Grid of the last accepted ready, or Null
    parcels,  \* the parcels that ready listed
    inside,   \* the parcel shown, or Null
    err,      \* an error was reported
    changed,  \* the last event changed the state
    lastOk    \* the last event was a well-formed viewer message from the viewer window on Own

vars == <<grid, parcels, inside, err, changed, lastOk>>

Init ==
    /\ grid = Null /\ parcels = {} /\ inside = Null /\ err = FALSE
    /\ changed = FALSE /\ lastOk = FALSE

\* applyViewerEvent: the next (grid, parcels, inside, err) for one event
Apply(o, v, m) ==
    LET ok == o = Own /\ v /\ m # Junk IN
    IF ~ok THEN <<grid, parcels, inside, err>>
    ELSE IF m.type = "ready" THEN <<m.grid, m.parcels, Null, FALSE>>
    ELSE IF m.type = "state" THEN
        IF m.grid # grid \/ (m.inside # Null /\ m.inside \notin parcels)
        THEN <<grid, parcels, inside, err>>
        ELSE <<grid, parcels, m.inside, err>>
    ELSE <<grid, parcels, inside, TRUE>>

Recv(o, v, m) ==
    LET n == Apply(o, v, m) IN
    /\ grid' = n[1] /\ parcels' = n[2] /\ inside' = n[3] /\ err' = n[4]
    /\ changed' = (n # <<grid, parcels, inside, err>>)
    /\ lastOk' = (o = Own /\ v /\ m # Junk)

Next == \E o \in Origins, v \in BOOLEAN, m \in Msgs : Recv(o, v, m)

Spec == Init /\ [][Next]_vars

TypeOK ==
    /\ grid \in Grids \cup {Null}
    /\ parcels \in SUBSET Parcels
    /\ inside \in Parcels \cup {Null}
    /\ err \in BOOLEAN /\ changed \in BOOLEAN /\ lastOk \in BOOLEAN

\* P-GRIDMAP-01
OnlyViewer == changed => lastOk
\* P-GRIDMAP-02
InsideListed == inside = Null \/ inside \in parcels
NoGridNoInside == grid = Null => inside = Null
=============================================================================
