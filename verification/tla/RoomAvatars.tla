---- MODULE RoomAvatars ----
EXTENDS Naturals
CONSTANTS People, Rooms, TTL
VARIABLES room, remaining, caller, visitors
vars == <<room, remaining, caller, visitors>>

Init ==
  /\ room = [p \in People |-> 0]
  /\ remaining = [p \in People |-> 0]
  /\ caller \in People
  /\ visitors = {}

Update(p, r) ==
  /\ caller' = p
  /\ room' = [room EXCEPT ![p] = r]
  /\ remaining' = [remaining EXCEPT ![p] = IF r = 0 THEN 0 ELSE TTL]
  /\ visitors' = {q \in People : q # p /\ room'[q] = r /\ remaining'[q] > 0}

Tick ==
  /\ remaining' = [p \in People |-> IF remaining[p] > 0 THEN remaining[p]-1 ELSE 0]
  /\ room' = [p \in People |-> IF remaining'[p] = 0 THEN 0 ELSE room[p]]
  /\ visitors' = {q \in visitors : remaining'[q] > 0}
  /\ UNCHANGED caller

Next == Tick \/ (\E p \in People, r \in Rooms \cup {0} : Update(p,r))
Spec == Init /\ [][Next]_vars
TypeOK ==
  /\ room \in [People -> Rooms \cup {0}]
  /\ remaining \in [People -> 0..TTL]
  /\ caller \in People
  /\ visitors \subseteq People
\* P-PULSE-04. One Grid, 0 means leave, avatar payload abstracted.
Private ==
  /\ \A p \in People : (remaining[p] = 0) <=> (room[p] = 0)
  /\ visitors = {q \in People \ {caller} : room[q] # 0 /\ room[q] = room[caller]}
====
