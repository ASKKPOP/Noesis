--------------------------- MODULE GoalDeployReceipt ---------------------------
EXTENDS Naturals
CONSTANT MaxRevision
VARIABLES phase, requestRevision, ownerRevision, active, joined, idOK,
          roleOK, versionOK, cardOK, readOK, sent, sentRevision, sentActive,
          payload, response, recorded
vars == <<phase, requestRevision, ownerRevision, active, joined, idOK,
          roleOK, versionOK, cardOK, readOK, sent, sentRevision, sentActive,
          payload, response, recorded>>
Replies == [http: BOOLEAN, target: BOOLEAN, nextVersion: BOOLEAN,
            stage: BOOLEAN, lineage: BOOLEAN, text: BOOLEAN]
EmptyReply == [http |-> FALSE, target |-> FALSE, nextVersion |-> FALSE,
               stage |-> FALSE, lineage |-> FALSE, text |-> FALSE]
Exact(r) == /\ r.http /\ r.target /\ r.nextVersion /\ r.stage /\ r.lineage /\ r.text
Current == active /\ ownerRevision = requestRevision /\ joined
Eligible == idOK /\ roleOK /\ versionOK /\ cardOK /\ readOK
Init == /\ phase = "start"
        /\ requestRevision \in 0..MaxRevision
        /\ ownerRevision \in requestRevision..MaxRevision
        /\ active \in BOOLEAN /\ joined \in BOOLEAN /\ idOK \in BOOLEAN
        /\ roleOK \in BOOLEAN /\ versionOK \in BOOLEAN /\ cardOK \in BOOLEAN
        /\ readOK \in BOOLEAN /\ sent = FALSE /\ sentRevision = 0 /\ sentActive = FALSE
        /\ payload = "none" /\ response = EmptyReply /\ recorded = FALSE
Read == /\ phase = "start"
        /\ phase' = IF Current /\ idOK THEN "read" ELSE "refused"
        /\ UNCHANGED <<requestRevision, ownerRevision, active, joined, idOK,
                       roleOK, versionOK, cardOK, readOK, sent, sentRevision,
                       sentActive, payload, response, recorded>>
OwnerChange == /\ ownerRevision < MaxRevision
               /\ ownerRevision' = ownerRevision + 1 /\ active' \in BOOLEAN
               /\ UNCHANGED <<phase, requestRevision, joined, idOK, roleOK, versionOK,
                              cardOK, readOK, sent, sentRevision, sentActive,
                              payload, response, recorded>>
Dispatch == /\ phase = "read"
            /\ IF Current /\ Eligible
               THEN /\ phase' = "sent" /\ sent' = TRUE
                    /\ sentRevision' = ownerRevision /\ sentActive' = active
                    /\ payload' = "fixed"
               ELSE /\ phase' = "refused"
                    /\ UNCHANGED <<sent, sentRevision, sentActive, payload>>
            /\ UNCHANGED <<requestRevision, ownerRevision, active, joined, idOK,
                           roleOK, versionOK, cardOK, readOK, response, recorded>>
Acknowledge == /\ phase = "sent" /\ response' \in Replies
               /\ recorded' = Exact(response') /\ phase' = "done"
               /\ UNCHANGED <<requestRevision, ownerRevision, active, joined, idOK,
                              roleOK, versionOK, cardOK, readOK, sent, sentRevision,
                              sentActive, payload>>
Next == Read \/ OwnerChange \/ Dispatch \/ Acknowledge \/ (phase \in {"refused", "done"} /\ UNCHANGED vars)
Spec == Init /\ [][Next]_vars
TypeOK == /\ phase \in {"start", "read", "sent", "refused", "done"}
          /\ requestRevision \in 0..MaxRevision /\ ownerRevision \in 0..MaxRevision
          /\ sentRevision \in 0..MaxRevision
          /\ \A b \in {active, joined, idOK, roleOK, versionOK, cardOK,
                       readOK, sent, sentActive, recorded} : b \in BOOLEAN
          /\ payload \in {"none", "fixed", "other"} /\ response \in Replies
\* P-GOALDEPLOY-01
DispatchAuthorized == sent => (Eligible /\ joined /\ sentActive /\ sentRevision = requestRevision)
\* P-GOALDEPLOY-02
ReceiptExact == /\ (sent => payload = "fixed")
                /\ (recorded <=> (phase = "done" /\ sent /\ Exact(response)))
=============================================================================
