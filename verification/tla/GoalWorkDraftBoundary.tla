---------------- MODULE GoalWorkDraftBoundary ----------------
EXTENDS Naturals
CONSTANT MaxTurns
VARIABLES configured, typed, current, valid, suffix, query, body, write, draft, published, sentRead, badPublish, badRead, turns
vars == <<configured, typed, current, valid, suffix, query, body, write, draft, published, sentRead, badPublish, badRead, turns>>
Init == /\ configured \in BOOLEAN
        /\ typed \in BOOLEAN
        /\ current \in BOOLEAN
        /\ valid \in BOOLEAN
        /\ suffix \in BOOLEAN
        /\ query \in BOOLEAN
        /\ body \in BOOLEAN
        /\ write \in BOOLEAN
        /\ draft = FALSE
        /\ published = FALSE
        /\ sentRead = FALSE
        /\ badPublish = FALSE
        /\ badRead = FALSE
        /\ turns = 0
Choose == /\ turns < MaxTurns
          /\ configured' \in BOOLEAN
          /\ typed' \in BOOLEAN
          /\ current' \in BOOLEAN
          /\ valid' \in BOOLEAN
          /\ suffix' \in BOOLEAN
          /\ query' \in BOOLEAN
          /\ body' \in BOOLEAN
          /\ write' \in BOOLEAN
          /\ turns' = turns + 1
          /\ UNCHANGED <<draft, published, sentRead, badPublish, badRead>>
Retain == /\ current /\ valid /\ configured /\ ~typed
          /\ draft' = TRUE
          /\ UNCHANGED <<configured, typed, current, valid, suffix, query, body, write, published, sentRead, badPublish, badRead, turns>>
Publish == /\ current /\ valid /\ (~configured \/ typed)
           /\ published' = TRUE
           /\ badPublish' = (badPublish \/ (configured /\ ~typed))
           /\ UNCHANGED <<configured, typed, current, valid, suffix, query, body, write, draft, sentRead, badRead, turns>>
Read == /\ current /\ (~configured \/ (~suffix /\ ~query /\ ~body /\ ~write))
        /\ sentRead' = TRUE
        /\ badRead' = (badRead \/ (configured /\ (suffix \/ query \/ body \/ write)))
        /\ UNCHANGED <<configured, typed, current, valid, suffix, query, body, write, draft, published, badPublish, turns>>
Next == Choose \/ Retain \/ Publish \/ Read
Spec == Init /\ [][Next]_vars
\* P-GOALWORKDRAFT-01
DraftPrivacy == ~badPublish
\* P-GOALWORKDRAFT-02
ParameterlessRead == ~badRead
=================================================================
