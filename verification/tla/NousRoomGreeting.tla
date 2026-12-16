---- MODULE NousRoomGreeting ----
EXTENDS Naturals
CONSTANTS A, B, Outsider, MaxReceipt
Pair == {A,B}
People == Pair \cup {Outsider}
Receipts == 1..MaxReceipt
Visits == Receipts \X Receipts
Empty == [sender |-> 0, acknowledged |-> 0, ackVisit |-> <<0,0>>]

VARIABLES epochs, live, friends, maps, greetings
vars == <<epochs,live,friends,maps,greetings>>

Current == <<epochs[A],epochs[B]>>
Ready == friends /\ live = Pair

Init ==
  /\ epochs = [a \in Pair |-> 0]
  /\ live = {}
  /\ friends = FALSE
  /\ maps = {}
  /\ greetings = [v \in Visits |-> Empty]

Enter(a) ==
  /\ epochs[a] < MaxReceipt
  /\ epochs' = [epochs EXCEPT ![a] = @ + 1]
  /\ live' = live \cup {a}
  /\ UNCHANGED <<friends,maps,greetings>>

Leave(a) ==
  /\ live' = live \ {a}
  /\ UNCHANGED <<epochs,friends,maps,greetings>>

Friendship ==
  /\ friends' = ~friends
  /\ UNCHANGED <<epochs,live,maps,greetings>>

ToggleMap(a) ==
  /\ maps' = IF a \in maps THEN maps \ {a} ELSE maps \cup {a}
  /\ UNCHANGED <<epochs,live,friends,greetings>>

Greet(a) ==
  /\ a \in Pair /\ Ready
  /\ greetings[Current] = Empty
  /\ greetings' = [greetings EXCEPT ![Current].sender = a]
  /\ UNCHANGED <<epochs,live,friends,maps>>

Acknowledge(a,id) ==
  /\ a \in Pair /\ Ready /\ id = Current
  /\ greetings[id].sender \in Pair \ {a}
  /\ greetings[id].acknowledged = 0
  /\ greetings' = [greetings EXCEPT ![id].acknowledged = a, ![id].ackVisit = Current]
  /\ UNCHANGED <<epochs,live,friends,maps>>

Next ==
  Friendship
  \/ (\E a \in Pair : Enter(a) \/ Leave(a) \/ ToggleMap(a))
  \/ (\E a \in People : Greet(a) \/ (\E id \in Visits : Acknowledge(a,id)))

Spec == Init /\ [][Next]_vars

\* P-ROOMSOCIAL-10. An acknowledgement records the other friend on the same visit.
RecipientOnly ==
  \A visit \in Visits :
    greetings[visit].acknowledged # 0 =>
      /\ {greetings[visit].sender, greetings[visit].acknowledged} = Pair
      /\ greetings[visit].ackVisit = visit

\* A retry cannot replace either delivery. A fresh visit has its own record.
SingleDelivery ==
  [][\A visit \in Visits :
      /\ (greetings[visit].sender # 0 =>
         greetings'[visit].sender = greetings[visit].sender)
      /\ (greetings[visit].acknowledged # 0 =>
         greetings'[visit] = greetings[visit])]_vars

ActiveDelivery == [][greetings' # greetings => Ready]_vars
====
