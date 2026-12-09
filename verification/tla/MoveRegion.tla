---------------------------- MODULE MoveRegion ----------------------------
(* Where a Nous stands is one fact (P-MOVE-01, P-MOVE-02).
   grid/src/integration/nous-runner.ts   handleMove
   grid/src/space/map.ts                 moveNous
   grid/src/registry/registry.ts         setRegion; the roster GET /api/v1/grid/nous reads it
   The map moves a Nous along a road to a place it is not at; the roster must follow, or the
   Nous is told it still stands where it was (before 2026-12-09 it was told so for ever). Each
   walk is saved as it happens (grid/src/db/grid-store.ts persistMoves), because the shutdown
   snapshot is cut off before it reaches positions; a restart may come at any time and restores
   only what was saved. A snapshot may still land at any time (Save).
   P-MOVE-01: the roster's region is the map's region, in the running Grid and in what is saved.
   P-MOVE-02: a walk moves a Nous exactly when there is a road from where it is to the place,
              and then it is audited once; any other walk changes nothing. *)
EXTENDS Naturals

CONSTANTS Nous, MaxAudit

\* Four of Genesis's places and the roads among them (grid/src/genesis/presets.ts).
Places == {"agora", "market", "library", "council"}
Roads == {<<"agora", "market">>, <<"agora", "library">>, <<"agora", "council">>, <<"library", "council">>}
Start == "agora"

VARIABLES map, roster, savedMap, savedRoster, audited
vars == <<map, roster, savedMap, savedRoster, audited>>

Road(a, b) == <<a, b>> \in Roads \/ <<b, a>> \in Roads

Init == /\ map = [n \in Nous |-> Start] /\ roster = [n \in Nous |-> Start]
        /\ savedMap = map /\ savedRoster = roster /\ audited = 0

\* handleMove: the map refuses a walk with no road or to where it already is.
Walk(n, t) == IF t # map[n] /\ Road(map[n], t) /\ audited < MaxAudit
              THEN /\ map' = [map EXCEPT ![n] = t]
                   /\ roster' = [roster EXCEPT ![n] = t]
                   /\ audited' = audited + 1
                   /\ savedMap' = map' /\ savedRoster' = roster' \* persistMoves
              ELSE UNCHANGED vars

Save == /\ savedMap' = map /\ savedRoster' = roster /\ UNCHANGED <<map, roster, audited>>
Restart == /\ map' = savedMap /\ roster' = savedRoster /\ UNCHANGED <<savedMap, savedRoster, audited>>

Next == \/ \E n \in Nous, t \in Places : Walk(n, t)
        \/ Save \/ Restart

Spec == Init /\ [][Next]_vars

TypeOK == map \in [Nous -> Places] /\ roster \in [Nous -> Places] /\ audited \in 0..MaxAudit
RosterIsMap == roster = map /\ savedRoster = savedMap
\* A restart never takes a Nous back: what is saved is where it stands.
SavedIsLive == savedMap = map /\ savedRoster = roster
\* P-MOVE-02: a step that changes where a Nous stands follows a road and is audited once.
MovesFollowRoads == [][\A n \in Nous : map'[n] # map[n] =>
                        (Road(map[n], map'[n]) /\ audited' = audited + 1) \/ (map'[n] = savedMap[n] /\ audited' = audited)]_vars
=============================================================================
