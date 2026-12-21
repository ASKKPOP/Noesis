---- MODULE MacCivicDeclaration ----
EXTENDS Naturals
(* P-MACCIVIC-01. Exact reviewed source and current local authority are required. *)
VARIABLES actor, revision, active, exact, permitted, granted
vars == <<actor,revision,active,exact,permitted,granted>>
Init == /\ actor=FALSE /\ revision=FALSE /\ active=FALSE /\ exact=FALSE /\ permitted=FALSE /\ granted=FALSE
Review == /\ actor' \in BOOLEAN /\ revision' \in BOOLEAN /\ active' \in BOOLEAN /\ exact' \in BOOLEAN /\ permitted' \in BOOLEAN /\ granted'=FALSE
Authorize == /\ granted'= (actor /\ revision /\ active /\ exact /\ permitted) /\ UNCHANGED <<actor,revision,active,exact,permitted>>
Next == Review \/ Authorize
Spec == Init /\ [][Next]_vars
ExactGrant == granted => actor /\ revision /\ active /\ exact /\ permitted
====
