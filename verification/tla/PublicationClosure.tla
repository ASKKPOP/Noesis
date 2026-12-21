---- MODULE PublicationClosure ----
EXTENDS TLC
VARIABLES stale, ready, exact, revoked, posted, pending, confirmed, withdrew, badWithdrawal
vars == <<stale, ready, exact, revoked, posted, pending, confirmed, withdrew, badWithdrawal>>
Init == /\ stale = FALSE /\ ready = FALSE /\ exact = FALSE
        /\ revoked = FALSE /\ posted = FALSE /\ pending = FALSE
        /\ confirmed = FALSE /\ withdrew = FALSE /\ badWithdrawal = FALSE
SetAuthority == /\ ready' \in BOOLEAN /\ exact' \in BOOLEAN
                /\ UNCHANGED <<stale, revoked, posted, pending, confirmed, withdrew, badWithdrawal>>
Close == /\ stale' = TRUE /\ pending' = TRUE
         /\ UNCHANGED <<ready, exact, revoked, posted, confirmed, withdrew, badWithdrawal>>
Publish == /\ ~revoked /\ posted' = TRUE
           /\ UNCHANGED <<stale, ready, exact, revoked, pending, confirmed, withdrew, badWithdrawal>>
Withdraw == /\ pending /\ ready /\ exact
            /\ revoked' = TRUE /\ withdrew' = TRUE
            /\ badWithdrawal' = (badWithdrawal \/ ~exact)
            /\ UNCHANGED <<stale, ready, exact, posted, pending, confirmed>>
Reconcile == /\ pending /\ ready /\ exact /\ revoked
             /\ confirmed' = TRUE
             /\ UNCHANGED <<stale, ready, exact, revoked, posted, pending, withdrew, badWithdrawal>>
Next == SetAuthority \/ Close \/ Publish \/ Withdraw \/ Reconcile
Spec == Init /\ [][Next]_vars
\* P-GOALPUBCLOSE-01
ExactWithdrawal == ~badWithdrawal /\ (withdrew => revoked)
ReceiptPreserved == [][posted => posted']_vars
\* P-GOALPUBCLOSE-02
ConfirmedRevoked == confirmed => (stale /\ pending /\ revoked)
====
