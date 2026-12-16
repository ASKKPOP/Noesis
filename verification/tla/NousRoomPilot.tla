---- MODULE NousRoomPilot ----
EXTENDS Naturals, FiniteSets
CONSTANTS A, B, C, MaxKey, TTL
Peers == {A,B}
People == {A,B,C}
Keys == 1..MaxKey
VARIABLES visited, lease, share, permission, phase, invited, approvals, verified
vars == <<visited,lease,share,permission,phase,invited,approvals,verified>>

Init ==
  /\ visited = [p \in People |-> {}]
  /\ lease = [p \in People |-> 0]
  /\ share = {}
  /\ permission = {}
  /\ phase = "none"
  /\ invited = {}
  /\ approvals = {}
  /\ verified = FALSE

Grant(p) ==
  /\ permission' = permission \cup {p}
  /\ UNCHANGED <<visited,lease,share,phase,invited,approvals,verified>>

Pause(p) ==
  /\ permission' = permission \ {p}
  /\ UNCHANGED <<visited,lease,share,phase,invited,approvals,verified>>

Enter(p,k) ==
  /\ p \in permission
  /\ lease[p] = 0
  /\ k \notin visited[p]
  /\ visited' = [visited EXCEPT ![p] = @ \cup {k}]
  /\ lease' = [lease EXCEPT ![p] = TTL]
  /\ UNCHANGED <<share,permission,phase,invited,approvals,verified>>

Retry(p,k) ==
  /\ k \in visited[p]
  /\ UNCHANGED vars

Sharing(p,on) ==
  /\ lease[p] > 0
  /\ share' = IF on THEN share \cup {p} ELSE share \ {p}
  /\ UNCHANGED <<visited,lease,permission,phase,invited,approvals,verified>>

Leave(p) ==
  /\ lease' = [lease EXCEPT ![p] = 0]
  /\ share' = share \ {p}
  /\ UNCHANGED <<visited,permission,phase,invited,approvals,verified>>

Tick ==
  /\ lease' = [p \in People |-> IF lease[p] > 0 THEN lease[p]-1 ELSE 0]
  /\ share' = {p \in share : lease'[p] > 0}
  /\ UNCHANGED <<visited,permission,phase,invited,approvals,verified>>

Overlap == Peers \subseteq share
Offer(p) ==
  /\ p = A
  /\ p \in permission
  /\ phase = "none"
  /\ Overlap
  /\ phase' = "offered"
  /\ invited' = Peers
  /\ approvals' = {p}
  /\ UNCHANGED <<visited,lease,share,permission,verified>>

Accept(p) ==
  /\ p = B
  /\ p \in permission
  /\ phase = "offered"
  /\ Overlap
  /\ phase' = "accepted"
  /\ approvals' = approvals \cup {p}
  /\ UNCHANGED <<visited,lease,share,permission,invited,verified>>

Withdraw(p) ==
  /\ p \in Peers
  /\ phase \in {"offered","accepted"}
  /\ phase' = "withdrawn"
  /\ UNCHANGED <<visited,lease,share,permission,invited,approvals,verified>>

Verify(p) ==
  /\ p = A
  /\ p \in permission
  /\ phase = "accepted"
  /\ Overlap
  /\ phase' = "verified"
  /\ verified' = TRUE
  /\ UNCHANGED <<visited,lease,share,permission,invited,approvals>>

Readers(p) == IF p \in invited THEN {phase} ELSE {}
Next == Tick \/
  (\E p \in People : Grant(p) \/ Pause(p) \/ Leave(p) \/ Offer(p) \/ Accept(p) \/ Withdraw(p) \/ Verify(p)
    \/ (\E k \in Keys : Enter(p,k) \/ Retry(p,k))
    \/ (\E on \in BOOLEAN : Sharing(p,on)))
Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ visited \in [People -> SUBSET Keys]
  /\ lease \in [People -> 0..TTL]
  /\ share \subseteq People
  /\ permission \subseteq People
  /\ phase \in {"none","offered","accepted","withdrawn","verified"}
  /\ invited \subseteq Peers
  /\ approvals \subseteq Peers
  /\ verified \in BOOLEAN

\* P-ROOMSOCIAL-03, P-ROOMSOCIAL-06.
JointConsent ==
  /\ (phase \in {"accepted","verified"} => approvals = Peers)
  /\ (verified => phase = "verified" /\ approvals = Peers)
  /\ Readers(C) = {}

\* P-ROOMSOCIAL-04, P-ROOMSOCIAL-05, P-ROOMSOCIAL-08.
ActiveShares == \A p \in share : lease[p] > 0 /\ Cardinality(visited[p]) > 0
====
