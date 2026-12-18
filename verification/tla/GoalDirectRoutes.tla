------------------------------ MODULE GoalDirectRoutes ------------------------------
EXTENDS Naturals
\* One prospective route-class table template with arbitrary method/policy/catalog membership,
\* and zero, one, or two reviewed rows. The real catalog test covers table entries, including dormant routes.
Methods == {"GET", "HEAD", "POST", "PATCH", "DELETE", "PUT"}
Policies == {"public", "civic", "visitor", "business", "other"}
Offerable == Policies \ {"other"}
Classes == {"restricted-service", "owner-consent", "blocked", "non-brain", "inactive"}
VARIABLES method, policy, stateful, catalog, registered, reviewCount, reviewedPolicy,
          queriedPolicy, disposition, accepted, candidate, checked
vars == <<method, policy, stateful, catalog, registered, reviewCount, reviewedPolicy,
          queriedPolicy, disposition, accepted, candidate, checked>>
Expected == registered /\ policy \in Offerable /\ ~catalog
            /\ (method \notin {"GET", "HEAD"} \/ stateful)
ValidEffectRead == ~stateful \/ (method = "GET" /\ Expected)
Coverage == ValidEffectRead /\
  (IF Expected THEN reviewCount = 1 /\ policy = reviewedPolicy ELSE reviewCount = 0)
Classify == IF reviewCount = 1 /\ queriedPolicy = reviewedPolicy THEN disposition ELSE "unclassified"
Init == /\ method \in Methods /\ policy \in Policies /\ stateful \in BOOLEAN
        /\ catalog \in BOOLEAN /\ registered \in BOOLEAN /\ reviewCount \in 0..2
        /\ reviewedPolicy \in Policies /\ queriedPolicy \in Policies /\ disposition \in Classes
        /\ accepted = FALSE /\ candidate = "unclassified" /\ checked = FALSE
Check == /\ ~checked /\ checked' = TRUE /\ accepted' = Coverage /\ candidate' = Classify
         /\ UNCHANGED <<method, policy, stateful, catalog, registered, reviewCount,
                         reviewedPolicy, queriedPolicy, disposition>>
Next == Check \/ (checked /\ UNCHANGED vars)
Spec == Init /\ [][Next]_vars
TypeOK == /\ method \in Methods /\ policy \in Policies /\ stateful \in BOOLEAN
          /\ catalog \in BOOLEAN /\ registered \in BOOLEAN /\ reviewCount \in 0..2
          /\ reviewedPolicy \in Policies /\ queriedPolicy \in Policies /\ disposition \in Classes
          /\ accepted \in BOOLEAN /\ candidate \in Classes \cup {"unclassified"} /\ checked \in BOOLEAN
\* P-GOALDIRECT-01: an accepted frontier has an exact row for every eligible route shape.
DirectExact == checked /\ accepted =>
  /\ ((registered /\ policy # "other" /\ ~catalog /\
       (method = "POST" \/ method = "PATCH" \/ method = "DELETE" \/ method = "PUT" \/ stateful))
      => reviewCount = 1 /\ policy = reviewedPolicy)
  /\ ((~registered \/ policy = "other" \/ catalog \/
       (method \in {"GET", "HEAD"} /\ ~stateful)) => reviewCount = 0)
  /\ (stateful => method = "GET" /\ reviewCount = 1)
\* P-GOALDIRECT-02: no unknown, duplicate or changed-policy route obtains a candidate classification.
CandidateExact == checked /\ candidate # "unclassified" =>
  reviewCount = 1 /\ queriedPolicy = reviewedPolicy /\ candidate = disposition
=============================================================================
