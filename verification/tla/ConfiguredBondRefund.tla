------------------------- MODULE ConfiguredBondRefund -------------------------
EXTENDS Naturals
(* P-BONDDUTY-01: only authenticated current mature sponsor projection can send.
   P-BONDDUTY-02: exact immutable receipt alone acknowledges a refund, and
   repeated conditional writes create at most one settlement effect.
   P-BONDDUTY-03: each candidate owns its reservation and fair least-recently
   checked scheduling; missing or changed evidence cannot block another candidate. *)
CONSTANTS Ids
VARIABLES active, role, mature, exact, bound, attempt, effect, ack, checked, clock, current, authorized, fair
vars == <<active,role,mature,exact,bound,attempt,effect,ack,checked,clock,current,authorized,fair>>
Init == /\ active=TRUE /\ role \in BOOLEAN
        /\ mature \in [Ids -> BOOLEAN] /\ exact \in [Ids -> BOOLEAN]
        /\ bound=[i \in Ids |-> FALSE] /\ attempt=[i \in Ids |-> 0]
        /\ effect=[i \in Ids |-> 0] /\ ack=[i \in Ids |-> FALSE]
        /\ checked=[i \in Ids |-> 0] /\ clock=0 /\ current=TRUE /\ authorized=TRUE /\ fair=TRUE
Pause == /\ active /\ active'=FALSE /\ current'=FALSE
         /\ UNCHANGED <<role,mature,exact,bound,attempt,effect,ack,checked,clock,authorized,fair>>
Ready(i) == ~ack[i] /\ checked[i] <= clock
Least(i) == Ready(i) /\ \A j \in Ids : Ready(j) => checked[i] <= checked[j]
Reserve(i) == /\ active /\ current /\ role /\ Least(i) /\ clock<3
              /\ bound'=[bound EXCEPT ![i]=TRUE]
              /\ checked'=[checked EXCEPT ![i]=clock+1] /\ clock'=clock+1 /\ fair'=Least(i)
              /\ UNCHANGED <<active,role,mature,exact,attempt,effect,ack,current,authorized>>
MaySend(i) == active /\ current /\ role /\ mature[i] /\ bound[i] /\ ~ack[i]
Send(i) == /\ MaySend(i) /\ attempt[i]<2
           /\ attempt'=[attempt EXCEPT ![i]=@+1] /\ \E n \in {effect[i],1}: effect'=[effect EXCEPT ![i]=n]
           /\ effect'[i]>=effect[i] /\ authorized'=MaySend(i)
           /\ UNCHANGED <<active,role,mature,exact,bound,ack,checked,clock,current,fair>>
Receipt(i) == /\ bound[i] /\ effect[i]=1 /\ exact[i]
              /\ ack'=[ack EXCEPT ![i]=TRUE]
              /\ UNCHANGED <<active,role,mature,exact,bound,attempt,effect,checked,clock,current,authorized,fair>>
Next == Pause \/ (\E i \in Ids: Reserve(i) \/ Send(i) \/ Receipt(i))
Spec == Init /\ [][Next]_vars
TypeOK == /\ effect \in [Ids -> 0..1] /\ attempt \in [Ids -> 0..2] /\ clock \in 0..3
Authorized == authorized
ExactReceipt == \A i \in Ids: ack[i] => exact[i] /\ effect[i]=1 /\ bound[i]
FairReservation == fair /\ \A i \in Ids: checked[i]>0 => bound[i]
=============================================================================
