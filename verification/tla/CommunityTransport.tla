---- MODULE CommunityTransport ----
EXTENDS Naturals,TLC
VARIABLES ready, current, exact, reserved, claimed, sent, receipt, confirmed, read, badSend, badRead
vars == <<ready,current,exact,reserved,claimed,sent,receipt,confirmed,read,badSend,badRead>>
Init == /\ ready = FALSE /\ current = FALSE /\ exact = FALSE /\ reserved = FALSE
        /\ claimed = FALSE /\ sent = 0 /\ receipt = FALSE /\ confirmed = FALSE
        /\ read = FALSE /\ badSend = FALSE /\ badRead = FALSE
Change == /\ ready' \in BOOLEAN /\ current' \in BOOLEAN /\ exact' \in BOOLEAN
          /\ UNCHANGED <<reserved,claimed,sent,receipt,confirmed,read,badSend,badRead>>
Reserve == /\ ready /\ current /\ exact /\ ~reserved
           /\ reserved' = TRUE /\ UNCHANGED <<ready,current,exact,claimed,sent,receipt,confirmed,read,badSend,badRead>>
Claim == /\ ready /\ current /\ exact /\ reserved /\ ~claimed
         /\ claimed' = TRUE /\ UNCHANGED <<ready,current,exact,reserved,sent,receipt,confirmed,read,badSend,badRead>>
Send == /\ ready /\ current /\ exact /\ claimed /\ sent = 0
        /\ sent' = sent+1 /\ badSend' = (~ready \/ ~current \/ ~exact)
        /\ UNCHANGED <<ready,current,exact,reserved,claimed,receipt,confirmed,read,badRead>>
Receipt == /\ sent=1 /\ receipt'=TRUE /\ UNCHANGED <<ready,current,exact,reserved,claimed,sent,confirmed,read,badSend,badRead>>
Confirm == /\ ready /\ exact /\ receipt
           /\ confirmed'=TRUE /\ UNCHANGED <<ready,current,exact,reserved,claimed,sent,receipt,read,badSend,badRead>>
Read == /\ ready /\ current /\ exact /\ read'=TRUE /\ badRead'=(~ready \/ ~current \/ ~exact)
        /\ UNCHANGED <<ready,current,exact,reserved,claimed,sent,receipt,confirmed,badSend>>
Next == Change \/ Reserve \/ Claim \/ Send \/ Receipt \/ Confirm \/ Read
Spec == Init /\ [][Next]_vars
\* P-COMMUNITYTRANSPORT-01
OneSend == sent<=1 /\ (sent=1 => reserved /\ claimed) /\ ~badSend
\* P-COMMUNITYTRANSPORT-02
ExactCurrent == ~badRead /\ (confirmed => receipt)
====
