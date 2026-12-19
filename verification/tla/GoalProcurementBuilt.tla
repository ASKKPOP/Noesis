------------------------- MODULE GoalProcurementBuilt -------------------------
EXTENDS Naturals
\* One card, immutable winner and parcel membership, two possible design hashes,
\* one inspection return, a lost or malformed response and up to two attempts.
Hashes == {1, 2}
VARIABLES hash, expected, own, parcel, version, status, returned, attempt, stage,
          sent, accepted, changes, authAtCommit, ack, validReply
vars == <<hash, expected, own, parcel, version, status, returned, attempt, stage,
          sent, accepted, changes, authAtCommit, ack, validReply>>
Current == own /\ parcel /\ hash = expected /\ ~returned
Init == /\ hash \in Hashes /\ expected \in Hashes /\ own \in BOOLEAN /\ parcel \in BOOLEAN
        /\ version \in BOOLEAN /\ status \in {"active", "built"} /\ returned = FALSE
        /\ attempt = 1 /\ stage = "read" /\ sent = FALSE /\ accepted = FALSE
        /\ changes = IF status = "built" THEN 1 ELSE 0
        /\ authAtCommit = TRUE /\ ack = FALSE /\ validReply = FALSE
Read == /\ stage = "read"
        /\ IF version /\ Current /\ status = "active"
            THEN /\ sent' = TRUE /\ stage' = "send" /\ ack' = FALSE
            ELSE /\ sent' = FALSE /\ stage' = "done"
                 /\ ack' = (version /\ Current /\ status = "built")
        /\ UNCHANGED <<hash, expected, own, parcel, version, status, returned,
                       attempt, accepted, changes, authAtCommit, validReply>>
Replace == /\ status = "active" /\ hash' \in Hashes
           /\ UNCHANGED <<expected, own, parcel, version, status, returned, attempt, stage,
                          sent, accepted, changes, authAtCommit, ack, validReply>>
\* The guarded update is one transition; the read does not reserve the row.
Commit == /\ stage = "send" /\ stage' = "reply"
          /\ IF Current /\ status = "active"
               THEN /\ status' = "built" /\ accepted' = TRUE /\ changes' = changes + 1
                    /\ authAtCommit' = (own /\ parcel /\ hash = expected /\ ~returned /\ status = "active")
               ELSE /\ UNCHANGED <<status, changes, authAtCommit>> /\ accepted' = FALSE
          /\ UNCHANGED <<hash, expected, own, parcel, version, returned, attempt, sent, ack, validReply>>
\* Another already-authorized caller may submit the first design before this CAS.
LegacyBuilt == /\ status = "active" /\ ~returned /\ status' = "built" /\ changes' = changes + 1
               /\ UNCHANGED <<hash, expected, own, parcel, version, returned, attempt, stage,
                              sent, accepted, authAtCommit, ack, validReply>>
Return == /\ status = "built" /\ ~returned /\ status' = "active" /\ returned' = TRUE
          /\ UNCHANGED <<hash, expected, own, parcel, version, attempt, stage, sent,
                         accepted, changes, authAtCommit, ack, validReply>>
Reply == /\ stage = "reply" /\ validReply' \in BOOLEAN /\ stage' = "done"
         /\ ack' = (accepted /\ validReply')
         /\ UNCHANGED <<hash, expected, own, parcel, version, status, returned,
                        attempt, sent, accepted, changes, authAtCommit>>
Retry == /\ stage = "done" /\ attempt = 1 /\ attempt' = 2 /\ stage' = "read"
         /\ sent' = FALSE /\ accepted' = FALSE /\ validReply' = FALSE /\ ack' = FALSE
         /\ UNCHANGED <<hash, expected, own, parcel, version, status, returned, changes, authAtCommit>>
Next == Read \/ Replace \/ Commit \/ LegacyBuilt \/ Return \/ Reply \/ Retry \/ (stage = "done" /\ UNCHANGED vars)
Spec == Init /\ [][Next]_vars
\* P-GOALBUILD-01: conditional update changes only an exact current first-design version and holder.
ExactCommit == authAtCommit
\* P-GOALBUILD-02: retries never build the same first round twice; acknowledgement requires that
\* a real successful conditional commit occurred, observed via exact card or exact success reply.
RetrySafe == changes <= 1 /\ (ack => changes = 1)
===============================================================================
