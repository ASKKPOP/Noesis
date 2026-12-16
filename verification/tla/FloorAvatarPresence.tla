-------------------- MODULE FloorAvatarPresence --------------------
EXTENDS Naturals, FiniteSets

CONSTANT PilotRoom, OtherRoom, NoRoom, LocalSlot, SharedPin, AnonymousPin

Rooms == {PilotRoom, OtherRoom, NoRoom}
Pins == {LocalSlot, SharedPin, AnonymousPin}

VARIABLES room, scope, localLive, peerLive, viewerSharing, peerSharing, markers
vars == <<room, scope, localLive, peerLive, viewerSharing, peerSharing, markers>>

Init ==
    /\ room = NoRoom
    /\ scope = NoRoom
    /\ localLive = FALSE
    /\ peerLive = FALSE
    /\ viewerSharing = FALSE
    /\ peerSharing = FALSE
    /\ markers = {}

Render(page, snapshot, own, peer, viewerShares, peerShares) ==
    IF page = PilotRoom /\ snapshot = page /\ own
    THEN IF peer THEN {LocalSlot, IF viewerShares /\ peerShares THEN SharedPin ELSE AnonymousPin} ELSE {LocalSlot}
    ELSE {}

Navigate(page) ==
    /\ room' = page
    /\ scope' = NoRoom
    /\ localLive' = FALSE
    /\ peerLive' = FALSE
    /\ viewerSharing' = FALSE
    /\ peerSharing' = FALSE
    /\ markers' = {}

Refresh(snapshot, own, peer, viewerShares, peerShares) ==
    /\ scope' = snapshot
    /\ localLive' = own
    /\ peerLive' = peer
    /\ viewerSharing' = viewerShares
    /\ peerSharing' = peerShares
    /\ markers' = Render(room, snapshot, own, peer, viewerShares, peerShares)
    /\ UNCHANGED room

ExpireLocal ==
    /\ localLive' = FALSE
    /\ markers' = {}
    /\ UNCHANGED <<room, scope, peerLive, viewerSharing, peerSharing>>

ExpirePeer ==
    /\ peerLive' = FALSE
    /\ markers' = markers \ {SharedPin, AnonymousPin}
    /\ UNCHANGED <<room, scope, localLive, viewerSharing, peerSharing>>

Next ==
    \/ \E page \in Rooms : Navigate(page)
    \/ \E snapshot \in Rooms, own \in BOOLEAN, peer \in BOOLEAN, viewerShares \in BOOLEAN, peerShares \in BOOLEAN :
        Refresh(snapshot, own, peer, viewerShares, peerShares)
    \/ ExpireLocal
    \/ ExpirePeer

Spec == Init /\ [][Next]_vars

TypeOK ==
    /\ room \in Rooms
    /\ scope \in Rooms
    /\ localLive \in BOOLEAN
    /\ peerLive \in BOOLEAN
    /\ viewerSharing \in BOOLEAN
    /\ peerSharing \in BOOLEAN
    /\ markers \subseteq Pins

\* P-FLOORAV-01
NoForeignOrStale ==
    /\ (LocalSlot \in markers => room = PilotRoom /\ scope = room /\ localLive)
    /\ (SharedPin \in markers => LocalSlot \in markers /\ peerLive /\ viewerSharing /\ peerSharing)
    /\ (AnonymousPin \in markers => LocalSlot \in markers /\ peerLive /\ ~(viewerSharing /\ peerSharing))

\* P-FLOORAV-01
BothOccupants ==
    (room = PilotRoom /\ scope = room /\ localLive /\ peerLive)
        => Cardinality(markers) = 2

=====================================================================
