--------------------------- MODULE GoalRouteRegistration ---------------------------
EXTENDS Naturals
\* A prospective concrete registered method/path in one mounted configuration.
\* For HEAD, getMatches encodes a mounted GET sharing the exact handler and path.
Kinds == {"ordinary", "head", "cors", "disabled-admin"}
VARIABLES kind, constrained, classReview, policyReview, headMarker, getMatches,
          getClass, getPolicy, checked, accepted
vars == <<kind, constrained, classReview, policyReview, headMarker, getMatches,
           getClass, getPolicy, checked, accepted>>
Infrastructure == kind \in {"cors", "disabled-admin"}
Covered == /\ ~constrained
           /\ (IF Infrastructure THEN ~classReview /\ ~policyReview
                ELSE IF kind = "head" THEN headMarker /\ getMatches /\ getClass /\ getPolicy
                                          /\ ~classReview /\ ~policyReview
                ELSE classReview /\ policyReview)
Init == /\ kind \in Kinds /\ constrained \in BOOLEAN
        /\ classReview \in BOOLEAN /\ policyReview \in BOOLEAN
        /\ headMarker \in BOOLEAN /\ getMatches \in BOOLEAN
        /\ getClass \in BOOLEAN /\ getPolicy \in BOOLEAN
        /\ checked = FALSE /\ accepted = FALSE
Check == /\ ~checked /\ checked' = TRUE /\ accepted' = Covered
         /\ UNCHANGED <<kind, constrained, classReview, policyReview, headMarker, getMatches, getClass, getPolicy>>
Next == Check \/ (checked /\ UNCHANGED vars)
Spec == Init /\ [][Next]_vars
\* P-GOALREG-01: only explicit reviewed ordinary identities or exact infrastructure exceptions.
RegistrationReviewed == checked /\ accepted =>
    /\ ~constrained
    /\ (kind = "ordinary" => classReview /\ policyReview)
    /\ (Infrastructure => ~classReview /\ ~policyReview)
\* P-GOALREG-02: a synthesized HEAD inherits its exact, reviewed GET only.
SameHeadHandler == checked /\ accepted /\ kind = "head" =>
    headMarker /\ getMatches /\ getClass /\ getPolicy /\ ~classReview /\ ~policyReview
=============================================================================
