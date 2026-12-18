----------------------- MODULE GoalStage0Prerequisites -----------------------
EXTENDS Naturals, FiniteSets
Names == {"a", "b", "c"}
Universe == Names \cup {"unknown"}
Kinds == {"allowed", "blocked", "outside"}
Reviewed == [a |-> "allowed", b |-> "blocked", c |-> "outside"]
Attributes == {"route", "wire", "schema"}
Clean == [name |-> "unknown", field |-> "none"]
Drifts == {Clean} \cup [name : Names, field : Attributes]
BasePolicy == [n \in Universe |-> IF n \in Names THEN 1 ELSE 0]
Nodes == {"shared", "branch", "prefix", "tail", "dynamic"}
RootNodes == {"shared", "branch"}
Children(n) == CASE n = "branch" -> {"prefix", "tail"}
                 [] n = "tail" -> {"dynamic"}
                 [] OTHER -> {}
Statuses == {"absent", "scalar", "target", "unsupported"}
WireVerbs == {"move", "speak", "vote", "internal", "blocked", "unknown"}
WireNames == [move |-> "a", speak |-> "b", vote |-> "c"]

VARIABLES mode, catalog, policy, drift, chosen, disposition, accepted,
          schema, pending, generated, result, rejected, finished, wireVerb, wireDisposition
vars == <<mode, catalog, policy, drift, chosen, disposition, accepted,
          schema, pending, generated, result, rejected, finished, wireVerb, wireDisposition>>

Present(counts) == {n \in Universe : counts[n] > 0}
DuplicateFree(counts) == \A n \in Universe : counts[n] <= 1
Metadata(n) == IF drift.name = n THEN [route |-> drift.field # "route",
                   wire |-> drift.field # "wire", schema |-> drift.field # "schema"]
                 ELSE [route |-> TRUE, wire |-> TRUE, schema |-> TRUE]
Matches(n) == Metadata(n) = [route |-> TRUE, wire |-> TRUE, schema |-> TRUE]
Coverage == DuplicateFree(catalog) /\ DuplicateFree(policy)
  /\ Present(catalog) = Present(policy)
  /\ \A n \in Present(catalog) : Matches(n)
Classify == IF chosen \in Names /\ Matches(chosen)
              THEN Reviewed[chosen] ELSE "unclassified"
WireClassify == CASE wireVerb = "internal" -> "internal"
                  [] wireVerb = "blocked" -> "blocked"
                  [] wireVerb \in DOMAIN WireNames ->
                       LET n == WireNames[wireVerb] IN
                       IF catalog[n] = 1 /\ Matches(n)
                       THEN Reviewed[n] ELSE "unclassified"
                  [] OTHER -> "unclassified"

\* Independently enumerate which nodes a schema declares reachable. Absent ancestors remove descendants.
Reachable == {n \in Nodes : schema[n] # "absent"
  /\ (n \in RootNodes
      \/ (n \in {"prefix", "tail"} /\ schema["branch"] # "absent")
      \/ (n = "dynamic" /\ schema["branch"] # "absent" /\ schema["tail"] # "absent"))}
Expected == {n \in Reachable : schema[n] = "target"}
HasUnsupported == \E n \in Reachable : schema[n] = "unsupported"

Init == /\ mode \in {"catalog", "privacy", "wire"}
  /\ catalog \in (IF mode \in {"catalog", "wire"} THEN [Universe -> 0..2] ELSE {BasePolicy})
  /\ policy \in (IF mode = "catalog" THEN [Universe -> 0..2] ELSE {BasePolicy})
  /\ policy["unknown"] = 0
  /\ Cardinality({n \in Names : policy[n] # 1}) <= 1
  /\ drift \in (IF mode \in {"catalog", "wire"} THEN Drifts ELSE {Clean})
  /\ chosen \in (IF mode = "catalog" THEN Universe ELSE {"unknown"})
  /\ disposition = "unclassified" /\ accepted = FALSE
  /\ schema \in (IF mode = "privacy" THEN [Nodes -> Statuses] ELSE {[n \in Nodes |-> "absent"]})
  /\ pending = (IF mode = "privacy" THEN RootNodes ELSE {})
  /\ generated = {} /\ result = {} /\ rejected = FALSE /\ finished = FALSE
  /\ wireVerb \in (IF mode = "wire" THEN WireVerbs ELSE {"unknown"})
  /\ wireDisposition = "unclassified"

CatalogCheck == /\ mode = "catalog" /\ ~finished
  /\ disposition' = Classify /\ accepted' = Coverage /\ finished' = TRUE
  /\ UNCHANGED <<mode, catalog, policy, drift, chosen, schema, pending, generated, result, rejected, wireVerb, wireDisposition>>

PrivacyVisit == /\ mode = "privacy" /\ ~finished /\ pending # {}
  /\ (\E n \in pending :
       IF schema[n] = "unsupported"
       THEN /\ rejected' = TRUE /\ pending' = {} /\ generated' = {} /\ finished' = TRUE
       ELSE /\ pending' = (pending \ {n}) \cup (IF schema[n] = "absent" THEN {} ELSE Children(n))
            /\ generated' = generated \cup (IF schema[n] = "target" THEN {n} ELSE {})
            /\ rejected' = rejected /\ finished' = FALSE)
  /\ UNCHANGED <<mode, catalog, policy, drift, chosen, disposition, accepted, schema, result, wireVerb, wireDisposition>>
PrivacyFinish == /\ mode = "privacy" /\ ~finished /\ pending = {}
  /\ result' = generated /\ finished' = TRUE
  /\ UNCHANGED <<mode, catalog, policy, drift, chosen, disposition, accepted, schema, pending, generated, rejected, wireVerb, wireDisposition>>

WireCheck == /\ mode = "wire" /\ ~finished
  /\ wireDisposition' = WireClassify /\ finished' = TRUE
  /\ UNCHANGED <<mode, catalog, policy, drift, chosen, disposition, accepted, schema, pending, generated, result, rejected, wireVerb>>
Next == CatalogCheck \/ PrivacyVisit \/ PrivacyFinish \/ WireCheck \/ (finished /\ UNCHANGED vars)
Spec == Init /\ [][Next]_vars
TypeOK == /\ catalog \in [Universe -> 0..2] /\ policy \in [Universe -> 0..2] /\ drift \in Drifts
          /\ chosen \in Universe /\ disposition \in Kinds \cup {"unclassified"}
          /\ schema \in [Nodes -> Statuses] /\ pending \subseteq Nodes
          /\ generated \subseteq Nodes /\ result \subseteq Nodes
          /\ mode \in {"catalog", "privacy", "wire"} /\ accepted \in BOOLEAN
          /\ rejected \in BOOLEAN /\ finished \in BOOLEAN
          /\ wireVerb \in WireVerbs /\ wireDisposition \in Kinds \cup {"internal", "unclassified"}
\* P-GOALCAT-01, P-GOALRUST-01: each accepted name occurs exactly once on both sides, with no changed fields.
CatalogExact == mode = "catalog" /\ finished =>
  /\ accepted = ((\A n \in Universe : (catalog[n] = 0 /\ policy[n] = 0)
                              \/ (catalog[n] = 1 /\ policy[n] = 1))
                    /\ (drift = Clean \/ catalog[drift.name] = 0))
  /\ ((chosen \notin Names \/ ~Matches(chosen)) => disposition = "unclassified")
\* P-GOALCAT-02, P-GOALRUST-02: the planner candidate has the reviewed allowed identity.
PlannerOnly == disposition = "allowed" => chosen = "a" /\ Matches(chosen)
\* P-GOALPRIV-01: the traversal returns every target on a supported path.
NoFieldOmitted == mode = "privacy" /\ finished /\ ~HasUnsupported =>
  result = Expected /\ ~rejected
\* P-GOALPRIV-02: any unsupported reachable descendant denies the entire output.
UnsupportedRejected == mode = "privacy" =>
  /\ (finished /\ HasUnsupported => rejected /\ result = {})
  /\ (~finished => result = {})
\* P-GOALWIRE-01: unknown verbs have no grant; bad or duplicate alias cannot qualify.
WireExact == mode = "wire" /\ finished =>
  /\ (wireVerb = "unknown" => wireDisposition = "unclassified")
  /\ (wireVerb \in DOMAIN WireNames =>
        IF catalog[WireNames[wireVerb]] = 1 /\ Matches(WireNames[wireVerb])
        THEN wireDisposition = Reviewed[WireNames[wireVerb]]
        ELSE wireDisposition = "unclassified")
\* P-GOALWIRE-02: only the reviewed allowed catalog alias can qualify for planning.
WirePlannerOnly == wireDisposition = "allowed" =>
  wireVerb = "move" /\ catalog["a"] = 1 /\ Matches("a")
=============================================================================
