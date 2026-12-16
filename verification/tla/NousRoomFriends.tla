---- MODULE NousRoomFriends ----
EXTENDS Naturals
CONSTANTS A, B, C, MaxEpoch, MaxVersion
People == {A,B,C}
Pair == {A,B}
VARIABLES visit, sharing, inviter, invitee, invitation, phase, proof, acceptedBy, acceptedFrom
vars == <<visit,sharing,inviter,invitee,invitation,phase,proof,acceptedBy,acceptedFrom>>

Init ==
  /\ visit = [p \in People |-> 0]
  /\ sharing = {}
  /\ inviter = 0
  /\ invitee = 0
  /\ invitation = 0
  /\ phase = "none"
  /\ proof = [p \in People |-> 0]
  /\ acceptedBy = 0
  /\ acceptedFrom = [p \in People |-> 0]

Enter(p) ==
  /\ visit[p] < MaxEpoch
  /\ visit' = [visit EXCEPT ![p] = @ + 1]
  /\ sharing' = sharing \cup {p}
  /\ UNCHANGED <<inviter,invitee,invitation,phase,proof,acceptedBy,acceptedFrom>>

StopSharing(p) ==
  /\ sharing' = sharing \ {p}
  /\ UNCHANGED <<visit,inviter,invitee,invitation,phase,proof,acceptedBy,acceptedFrom>>

Offer(p,q) ==
  /\ {p,q} = Pair
  /\ Pair \subseteq sharing
  /\ phase = "none"
  /\ inviter' = p
  /\ invitee' = q
  /\ invitation' = invitation + 1
  /\ phase' = "offered"
  /\ proof' = visit
  /\ acceptedBy' = 0
  /\ acceptedFrom' = [observer \in People |-> 0]
  /\ UNCHANGED <<visit,sharing>>

Accept(p,i) ==
  /\ phase = "offered"
  /\ p = invitee
  /\ i = invitation
  /\ Pair \subseteq sharing
  /\ \A q \in Pair : proof[q] = visit[q]
  /\ phase' = "friends"
  /\ acceptedBy' = p
  /\ acceptedFrom' = [observer \in People |-> IF observer \in sharing THEN visit[observer] ELSE 0]
  /\ UNCHANGED <<visit,sharing,inviter,invitee,invitation,proof>>

Close(p,i) ==
  /\ phase \in {"offered","friends"}
  /\ p \in Pair
  /\ i = invitation
  /\ phase' = "closed"
  /\ acceptedBy' = 0
  /\ acceptedFrom' = [observer \in People |-> 0]
  /\ UNCHANGED <<visit,sharing,inviter,invitee,invitation,proof>>

Expire ==
  /\ phase = "offered"
  /\ phase' = "closed"
  /\ UNCHANGED <<visit,sharing,inviter,invitee,invitation,proof,acceptedBy,acceptedFrom>>

Next ==
  Expire \/ (\E p \in People : Enter(p) \/ StopSharing(p)
    \/ (\E q \in People : Offer(p,q))
    \/ (\E i \in 1..MaxVersion : Accept(p,i) \/ Close(p,i)))
Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ visit \in [People -> 0..MaxEpoch]
  /\ sharing \subseteq People
  /\ inviter \in People \cup {0}
  /\ invitee \in People \cup {0}
  /\ invitation \in 0..MaxVersion
  /\ phase \in {"none","offered","friends","closed"}
  /\ proof \in [People -> 0..MaxEpoch]
  /\ acceptedBy \in People \cup {0}
  /\ acceptedFrom \in [People -> 0..MaxEpoch]

Card(p) == IF phase = "friends" /\ p \in Pair THEN Pair \ {p} ELSE {}

\* P-ROOMSOCIAL-01: the current invitation has both independent consents.
Mutual ==
  phase = "friends" => (acceptedBy = invitee /\ inviter # invitee /\ {inviter,invitee} = Pair /\ invitation > 0
     /\ (\A q \in Pair : acceptedFrom[q] = proof[q] /\ proof[q] > 0))

\* P-ROOMSOCIAL-02: neither pending nor removed relationships disclose either card.
Private ==
  /\ Card(C) = {}
  /\ (phase # "friends" => Card(A) = {} /\ Card(B) = {})
  /\ (phase = "friends" => Card(A) = {B} /\ Card(B) = {A})
====
