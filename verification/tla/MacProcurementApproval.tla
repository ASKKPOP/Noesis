------------------------ MODULE MacProcurementApproval ------------------------
EXTENDS Naturals
CONSTANT MaxRevision, MaxPayload
VARIABLES revision, reviewed, payload, valid, identity, preview, sent, sentCurrent, sentExact
vars == <<revision,reviewed,payload,valid,identity,preview,sent,sentCurrent,sentExact>>
Init == /\ revision=0 /\ reviewed=0 /\ payload=0 /\ valid=FALSE /\ identity=FALSE
        /\ preview=0 /\ sent=FALSE /\ sentCurrent=TRUE /\ sentExact=TRUE
Review == /\ reviewed'=revision /\ identity' \in BOOLEAN /\ valid'=FALSE /\ payload'=0 /\ preview'=0
          /\ UNCHANGED <<revision,sent,sentCurrent,sentExact>>
Edit == /\ payload' \in 1..MaxPayload /\ valid' \in BOOLEAN /\ preview'=0
        /\ UNCHANGED <<revision,reviewed,identity,sent,sentCurrent,sentExact>>
Prepare == /\ reviewed=revision /\ identity /\ valid /\ payload>0 /\ preview'=payload
           /\ UNCHANGED <<revision,reviewed,payload,valid,identity,sent,sentCurrent,sentExact>>
Change == /\ revision<MaxRevision /\ revision'=revision+1 /\ preview'=0
          /\ UNCHANGED <<reviewed,payload,valid,identity,sent,sentCurrent,sentExact>>
Submit == /\ reviewed=revision /\ identity /\ valid /\ preview>0 /\ preview=payload
          /\ sent'=TRUE /\ sentCurrent'=(reviewed=revision /\ identity)
          /\ sentExact'=(preview=payload /\ preview>0 /\ valid) /\ preview'=0
          /\ UNCHANGED <<revision,reviewed,payload,valid,identity>>
Next == Review \/ Edit \/ Prepare \/ Change \/ Submit \/ UNCHANGED vars
Spec == Init /\ [][Next]_vars
\* P-MACPROC-01: an approval cannot leave the panel under a stale identity or revision.
Scope == sent => sentCurrent
\* P-MACPROC-02: explicit preview submission of the same validated owner fields is required.
Exact == sent => sentExact
==============================================================================
