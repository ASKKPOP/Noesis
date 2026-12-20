---- MODULE PublicationSend ----
EXTENDS Naturals,TLC
VARIABLES ready,current,exact,approved,claimed,sent,posted,recorded,badSend
vars == <<ready,current,exact,approved,claimed,sent,posted,recorded,badSend>>
Init == /\ ready=FALSE /\ current=FALSE /\ exact=FALSE /\ approved=FALSE /\ claimed=FALSE
        /\ sent=0 /\ posted=FALSE /\ recorded=FALSE /\ badSend=FALSE
Change == /\ ready' \in BOOLEAN /\ current' \in BOOLEAN /\ exact' \in BOOLEAN /\ approved' \in BOOLEAN
          /\ UNCHANGED <<claimed,sent,posted,recorded,badSend>>
Claim == /\ ready /\ current /\ exact /\ approved /\ ~claimed /\ claimed'=TRUE
         /\ UNCHANGED <<ready,current,exact,approved,sent,posted,recorded,badSend>>
Send == /\ ready /\ current /\ exact /\ approved /\ claimed /\ sent=0
        /\ sent'=1 /\ badSend'=(~ready \/ ~current \/ ~exact \/ ~approved)
        /\ UNCHANGED <<ready,current,exact,approved,claimed,posted,recorded>>
Accept == /\ sent=1 /\ posted'=TRUE /\ UNCHANGED <<ready,current,exact,approved,claimed,sent,recorded,badSend>>
Reconcile == /\ ready /\ exact /\ posted /\ recorded'=TRUE
             /\ UNCHANGED <<ready,current,exact,approved,claimed,sent,posted,badSend>>
Next == Change \/ Claim \/ Send \/ Accept \/ Reconcile
Spec == Init /\ [][Next]_vars
\* P-GOALPUBSEND-01
Safety == sent<=1 /\ (sent=1 => claimed) /\ ~badSend /\ (recorded => posted)
====
