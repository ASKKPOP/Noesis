------------------------------ MODULE CrewView ------------------------------
(***************************************************************************)
(* Model of which renderer draws the outside of the crew-built Grid        *)
(* (D-V3-45/46) on the Grid Station View, as the page and Bevy act in any  *)
(* order:                                                                  *)
(*                                                                         *)
(*   dashboard/src/components/worldmap/crew-view.ts      outsideStep      *)
(*   dashboard/src/lib/stores/grid-station-store.ts      the store        *)
(*                                                                         *)
(*   Attach        the page hands over Bevy's box (setBevyHost(el)); a     *)
(*                 mount starts unless Bevy has failed or one is live      *)
(*   Detach        the box leaves the page (setBevyHost(null)): a live     *)
(*                 mount is disposed                                       *)
(*   MountOk(g)    the mount started for box g built and drew the crew    *)
(*                 view (onCrewReady(true), not the app's first frame)     *)
(*   MountFail(g)  that mount could not run (no WebGL2, no bundle, model   *)
(*                 refused, late): a failure of Bevy only if g is the box  *)
(*                 in the page; for a box that has left, nothing           *)
(*   Superseded(g) a newer mount (another map on the page) took over: not  *)
(*                 a failure                                               *)
(*   Fatal         the live Bevy app stopped (a panic)                     *)
(*   ViewerMap     the viewer's messages changed the room open and the     *)
(*                 rooms it can enter (GridMap.tla models that part)       *)
(*   Pick(p)       a click in the live Bevy app on parcel p (or empty)     *)
(*                                                                         *)
(* Mounts in flight settle in any order; boxes come and go.               *)
(*                                                                         *)
(* P-CREWVIEW-01  one renderer at a time: Bevy exactly while one live      *)
(*                mount is in the page, shown only with no room open, and *)
(*                the viewer's loop paused exactly then; after a real      *)
(*                failure the viewer draws it for good, and only then.     *)
(*                (Regression: the first version counted a superseded or  *)
(*                abandoned mount as a failure — ThreeOnlyIfReal.)         *)
(* P-CREWVIEW-02  the page asks the viewer to open a room only after a     *)
(*                pick on a showing Bevy, and only a room it listed.       *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets

CONSTANTS Parcels, MaxBoxes, Null

VARIABLES
    renderer,   \* "starting" | "bevy" | "three"
    box,        \* the box in the page (1..MaxBoxes), or 0 for none
    boxes,      \* how many boxes the page has handed over so far
    pending,    \* the boxes whose mount is in flight
    live,       \* a live (mounted, not disposed) Bevy app
    inside,     \* the room open in the viewer, or Null
    enterable,  \* the rooms the viewer can enter
    failed,     \* history: a mount for the box in the page failed, or the app stopped
    paused,     \* the viewer was last told to pause its render loop
    opened,     \* the room the last action asked the viewer to open, or Null
    openOk      \* history: that ask came from a pick on a showing Bevy, for a listed room

vars == <<renderer, box, boxes, pending, live, inside, enterable, failed, paused, opened, openOk>>

Shown == renderer = "bevy" /\ inside = Null

Init ==
    /\ renderer = "starting" /\ box = 0 /\ boxes = 0 /\ pending = {} /\ live = FALSE
    /\ inside = Null /\ enterable = {} /\ failed = FALSE /\ paused = FALSE /\ opened = Null /\ openOk = TRUE

\* the store's set(): after any change the viewer is told to pause exactly while Bevy shows
Tell == paused' = (renderer' = "bevy" /\ inside' = Null)

\* setBevyHost(el) -> tryMount
Attach ==
    /\ box = 0 /\ boxes < MaxBoxes
    /\ boxes' = boxes + 1 /\ box' = boxes + 1
    /\ pending' = IF renderer # "three" /\ ~live THEN pending \cup {boxes + 1} ELSE pending
    /\ opened' = Null
    /\ UNCHANGED <<renderer, live, inside, enterable, failed, openOk>>
    /\ Tell

\* setBevyHost(null): dispose, step detached
Detach ==
    /\ box # 0
    /\ box' = 0 /\ live' = FALSE
    /\ renderer' = IF renderer = "bevy" THEN "starting" ELSE renderer
    /\ opened' = Null
    /\ UNCHANGED <<boxes, pending, inside, enterable, failed, openOk>>
    /\ Tell

\* the mount's promise resolves: kept only for the box in the page, with none live and Bevy not failed
MountOk(g) ==
    /\ g \in pending
    /\ pending' = pending \ {g}
    /\ IF g = box /\ ~live /\ renderer # "three"
       THEN /\ live' = TRUE
            /\ renderer' = IF renderer = "starting" THEN "bevy" ELSE renderer
       ELSE UNCHANGED <<live, renderer>>
    /\ opened' = Null
    /\ UNCHANGED <<box, boxes, inside, enterable, failed, openOk>>
    /\ Tell

\* the mount's promise rejects: for the box in the page, fail() disposes any live app and steps
\* failed; for a box that has left the page the rejection is ignored
MountFail(g) ==
    /\ g \in pending
    /\ pending' = pending \ {g}
    /\ IF g = box
       THEN renderer' = "three" /\ live' = FALSE /\ failed' = TRUE
       ELSE UNCHANGED <<renderer, live, failed>>
    /\ opened' = Null
    /\ UNCHANGED <<box, boxes, inside, enterable, openOk>>
    /\ Tell

\* the mount rejects as superseded: ignored, whichever box it was for
Superseded(g) ==
    /\ g \in pending
    /\ pending' = pending \ {g}
    /\ opened' = Null
    /\ UNCHANGED <<renderer, box, boxes, live, inside, enterable, failed, openOk>>
    /\ Tell

\* onFatal: the app has left the page
Fatal ==
    /\ live
    /\ renderer' = "three" /\ live' = FALSE /\ failed' = TRUE
    /\ opened' = Null
    /\ UNCHANGED <<box, boxes, pending, inside, enterable, openOk>>
    /\ Tell

\* step map
ViewerMap(i, E) ==
    /\ inside' = i /\ enterable' = E
    /\ opened' = Null
    /\ UNCHANGED <<renderer, box, boxes, pending, live, failed, openOk>>
    /\ Tell

\* step pick: only the live app calls back
Pick(p) ==
    /\ live
    /\ LET o == IF Shown /\ p # Null /\ p \in enterable THEN p ELSE Null IN
       /\ opened' = o
       /\ openOk' = (openOk /\ (o # Null => (Shown /\ o \in enterable)))
    /\ UNCHANGED <<renderer, box, boxes, pending, live, inside, enterable, failed, paused>>

Next ==
    \/ Attach \/ Detach \/ Fatal
    \/ \E g \in 1..MaxBoxes : MountOk(g) \/ MountFail(g) \/ Superseded(g)
    \/ \E i \in Parcels \cup {Null}, E \in SUBSET Parcels : ViewerMap(i, E)
    \/ \E p \in Parcels \cup {Null} : Pick(p)

Spec == Init /\ [][Next]_vars

TypeOK ==
    /\ renderer \in {"starting", "bevy", "three"}
    /\ box \in 0..MaxBoxes /\ boxes \in 0..MaxBoxes /\ pending \subseteq 1..MaxBoxes
    /\ live \in BOOLEAN /\ failed \in BOOLEAN /\ paused \in BOOLEAN /\ openOk \in BOOLEAN
    /\ inside \in Parcels \cup {Null} /\ enterable \subseteq Parcels
    /\ opened \in Parcels \cup {Null}

\* P-CREWVIEW-01
OneRenderer == (renderer = "bevy") <=> live
BevyInPage == live => box # 0
FailSticky == failed => renderer = "three"
ThreeOnlyIfReal == renderer = "three" => failed
OneDrawing == paused <=> Shown
\* P-CREWVIEW-02
OpenOnlyListed == openOk
=============================================================================
