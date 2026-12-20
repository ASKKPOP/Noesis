---------------------------- MODULE GoalSharing ----------------------------
EXTENDS Naturals, TLC
CONSTANT Day, MaxTick, Visits
VARIABLES part, tick, visit, offeredVisit, meeting, offeredBy, confirmedBy,
          confirmedAt, blocked, bothActive, colocated,
          member, linked, open, exact, actorActive, peerActive, readBy, changeBy, changeOp

Vars == <<part,tick,visit,offeredVisit,meeting,offeredBy,confirmedBy,confirmedAt,
          blocked,bothActive,colocated,member,linked,open,exact,actorActive,peerActive,
          readBy,changeBy,changeOp>>
M == <<tick,visit,offeredVisit,meeting,offeredBy,confirmedBy,confirmedAt,bothActive,colocated>>
W == <<member,linked,open,exact,actorActive,peerActive,readBy,changeBy,changeOp>>
Peers == {"owner","peer"}
Actors == Peers \cup {"stranger"}
Init ==
  /\ part \in {"encounter","work"}
  /\ tick = 0 /\ visit \in Visits /\ offeredVisit = 0
  /\ meeting = "withdrawn" /\ offeredBy = "none" /\ confirmedBy = "none" /\ confirmedAt = 0
  /\ blocked = FALSE /\ bothActive = TRUE /\ colocated = TRUE
  /\ member = "none" /\ linked = FALSE /\ open = TRUE /\ exact = TRUE
  /\ actorActive = TRUE /\ peerActive = TRUE /\ readBy = "none" /\ changeBy = "none" /\ changeOp = "none"

Advance == /\ tick < MaxTick /\ tick' = tick+1
           /\ UNCHANGED <<visit,offeredVisit,meeting,offeredBy,confirmedBy,confirmedAt,blocked,bothActive,colocated>>
Environment == /\ visit' \in Visits /\ colocated' \in BOOLEAN /\ bothActive' \in BOOLEAN
               /\ UNCHANGED <<tick,offeredVisit,meeting,offeredBy,confirmedBy,confirmedAt,blocked>>
Offer(a,current) ==
  /\ current /\ a \in Peers /\ bothActive /\ colocated /\ ~blocked /\ visit # offeredVisit
  /\ meeting' = "offered" /\ offeredBy' = a /\ offeredVisit' = visit /\ confirmedBy' = "none"
  /\ UNCHANGED <<tick,visit,confirmedAt,blocked,bothActive,colocated>>
Confirm(a,current,idCurrent) ==
  /\ current /\ idCurrent /\ a \in Peers /\ bothActive /\ colocated /\ ~blocked
  /\ meeting = "offered" /\ a # offeredBy /\ visit = offeredVisit
  /\ meeting' = "confirmed" /\ confirmedBy' = a /\ confirmedAt' = tick
  /\ UNCHANGED <<tick,visit,offeredVisit,offeredBy,blocked,bothActive,colocated>>
Withdraw ==
  /\ meeting' = "withdrawn" /\ confirmedBy' = "none"
  /\ UNCHANGED <<tick,visit,offeredVisit,offeredBy,confirmedAt,blocked,bothActive,colocated>>
Block ==
  /\ blocked' = TRUE /\ meeting' = "withdrawn" /\ confirmedBy' = "none"
  /\ UNCHANGED <<tick,visit,offeredVisit,offeredBy,confirmedAt,bothActive,colocated>>
Unblock ==
  /\ blocked' = FALSE /\ UNCHANGED M
EncounterStep ==
  /\ part = "encounter"
  /\ (Advance \/ Environment \/ Withdraw \/ Block \/ Unblock
     \/ (\E a \in Actors, c \in BOOLEAN: Offer(a,c))
     \/ (\E a \in Actors, c \in BOOLEAN, i \in BOOLEAN: Confirm(a,c,i)))
  /\ UNCHANGED <<part,W>>

Allowed(a,current) ==
 actorActive /\ open /\ exact /\ current /\ linked
 /\ (a="owner" \/ (a="peer" /\ peerActive /\ ~blocked /\ member="active"))
Read(a,current) ==
  /\ Allowed(a,current) /\ readBy' = a
  /\ UNCHANGED <<member,linked,open,exact,actorActive,peerActive,blocked,changeBy,changeOp>>
WorkEnvironment ==
  /\ open' \in BOOLEAN /\ exact' \in BOOLEAN /\ blocked' \in BOOLEAN
  /\ actorActive' \in BOOLEAN /\ peerActive' \in BOOLEAN /\ readBy' = "none"
  /\ UNCHANGED <<member,linked,changeBy,changeOp>>
MemberOp(a,op,current) ==
  /\ current /\ actorActive
  /\ CASE op="invite" -> a="owner" /\ open /\ peerActive /\ ~blocked /\ member \in {"none","left"} /\ member'="invited"
       [] op="accept" -> a="peer" /\ open /\ peerActive /\ ~blocked /\ member="invited" /\ member'="accepted"
       [] op="activate" -> a="owner" /\ open /\ peerActive /\ ~blocked /\ member="accepted" /\ member'="active"
       [] op="remove" -> a="owner" /\ member \in {"invited","accepted","active"} /\ member'="left"
       [] op="leave" -> a="peer" /\ member \in {"invited","accepted","active"} /\ member'="left"
  /\ changeBy'=a /\ changeOp'=op /\ readBy'="none"
  /\ UNCHANGED <<linked,open,exact,actorActive,peerActive,blocked>>
LinkOp(a,enable,current) ==
  /\ current /\ actorActive /\ a="owner" /\ (enable => open)
  /\ linked'=enable /\ changeBy'=a /\ changeOp'="link" /\ readBy'="none"
  /\ UNCHANGED <<member,open,exact,actorActive,peerActive,blocked>>
WorkStep ==
  /\ part="work"
  /\ (WorkEnvironment
     \/ (\E a \in Actors, c \in BOOLEAN: Read(a,c))
     \/ (\E a \in Actors, c \in BOOLEAN, op \in {"invite","accept","activate","remove","leave"}: MemberOp(a,op,c))
     \/ (\E a \in Actors, c \in BOOLEAN, enable \in BOOLEAN: LinkOp(a,enable,c)))
  /\ UNCHANGED <<part,M>>
Next == EncounterStep \/ WorkStep
Spec == Init /\ [][Next]_Vars

\* P-GOALSHARE-01: confirmation retains the two parties and blocks invalidate it.
ReceiptSafety == meeting = "confirmed" =>
    offeredBy \in Peers /\ confirmedBy \in Peers /\ confirmedBy # offeredBy
    /\ offeredVisit \in Visits /\ ~blocked /\ confirmedAt <= tick
EncounterVisible == meeting="confirmed" /\ bothActive /\ ~blocked /\ confirmedAt <= tick /\ tick < confirmedAt+Day
ExpirySafety == (tick >= confirmedAt+Day \/ blocked \/ ~bothActive) => ~EncounterVisible
\* P-GOALSHARE-02: every recorded read audience remains authorized at its linearization point.
Audience == readBy # "none" => Allowed(readBy,TRUE)
\* P-GOALSHARE-03: only the addressed actor can perform each recorded mutation.
RosterSafety == /\ (changeOp \in {"link","invite","activate","remove"} => changeBy = "owner")
                /\ (changeOp \in {"accept","leave"} => changeBy = "peer")
=============================================================================
