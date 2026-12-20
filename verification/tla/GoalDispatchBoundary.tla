------------------------- MODULE GoalDispatchBoundary -------------------------
EXTENDS Naturals
CONSTANT MaxRevision
VARIABLES phase, origin, expectedOwner, reviewed, validProjection, approved, candidate,
          revision, issuedRevision, sendRevision, sent, verdict
vars == <<phase, origin, expectedOwner, reviewed, validProjection, approved, candidate,
          revision, issuedRevision, sendRevision, sent, verdict>>
Origins == {"planner", "obligations", "work", "governance"}
Projections == {"public", "altered-path", "altered-query", "altered-nested-value", "altered-key"}
Init == /\ phase = "idle"
        /\ origin = "planner" /\ expectedOwner = "obligations" /\ reviewed = FALSE /\ validProjection = FALSE
        /\ approved = "public" /\ candidate = "public"
        /\ revision = 0 /\ issuedRevision = 0 /\ sendRevision = 0 /\ sent = FALSE /\ verdict = "none"
Issue == /\ phase = "idle"
         /\ origin' \in Origins /\ expectedOwner' \in Origins \ {"planner"}
         /\ reviewed' \in BOOLEAN /\ validProjection' \in BOOLEAN
         /\ approved' = "public" /\ candidate' \in Projections
         /\ issuedRevision' = revision /\ sendRevision' = revision /\ sent' = FALSE /\ verdict' = "none"
         /\ phase' = IF origin' = expectedOwner' /\ reviewed' /\ validProjection' THEN "issued" ELSE "done"
         /\ UNCHANGED revision
Revoke == /\ revision < MaxRevision /\ revision' = revision + 1
          /\ UNCHANGED <<phase, origin, expectedOwner, reviewed, validProjection, approved, candidate,
                         issuedRevision, sendRevision, sent, verdict>>
Dispatch == /\ phase = "issued"
            /\ phase' = "done"
            /\ sendRevision' = revision
            /\ sent' = (issuedRevision = revision /\ approved = candidate)
            /\ verdict' = IF sent' THEN "exact-current" ELSE "refused"
            /\ UNCHANGED <<origin, expectedOwner, reviewed, validProjection, approved, candidate,
                           revision, issuedRevision>>
Retry == /\ phase = "done" /\ phase' = "idle" /\ sent' = FALSE /\ verdict' = "none"
         /\ UNCHANGED <<origin, expectedOwner, reviewed, validProjection, approved, candidate,
                        revision, issuedRevision, sendRevision>>
Idle == UNCHANGED vars
Next == Issue \/ Revoke \/ Dispatch \/ Retry \/ Idle
Spec == Init /\ [][Next]_vars
\* P-GOALBOUND-01
IndependentOwner == /\ (phase = "issued" => origin = expectedOwner /\ reviewed)
                    /\ (sent => origin = expectedOwner /\ origin # "planner" /\ reviewed)
\* P-GOALBOUND-02. Dispatch records the authorization at send time, since revocation
\* may happen after a request has left the Brain.
ExactProjection == /\ (sent => phase = "done" /\ approved = candidate /\ issuedRevision = sendRevision /\ verdict = "exact-current")
                   /\ (phase = "idle" => ~sent)
\* P-GOALBOUND-03. A malformed or ambiguous approved projection cannot issue or send.
UnambiguousProjection == ((phase = "issued" \/ sent) => validProjection)
TypeOK == /\ revision \in 0..MaxRevision /\ issuedRevision \in 0..revision /\ sendRevision \in 0..revision
          /\ origin \in Origins /\ expectedOwner \in Origins \ {"planner"}
          /\ phase \in {"idle", "issued", "done"} /\ sent \in BOOLEAN
          /\ reviewed \in BOOLEAN /\ validProjection \in BOOLEAN /\ candidate \in Projections /\ approved = "public"
=============================================================================
