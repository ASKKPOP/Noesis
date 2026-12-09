------------------------------ MODULE PolisGate ------------------------------
(* The government_only gate (2026-12-09), grid/src/civic-registry/government-session.ts polisGate,
   used by the onRequest hook in grid/src/api/server.ts. Requests arrive one by one, each with a
   route (a court-order route or a law route) and a session's claims (issuer, court order, law);
   the gate lets it through or refuses it. P-GOVGATE-01..03. *)
EXTENDS Naturals, FiniteSets

Routes  == {"court", "law"}
Issuers == {"polis", "operator", "other"}
Claims  == [iss : Issuers, court : BOOLEAN, law : BOOLEAN]

Gate(route, c) ==
    /\ c.iss = "polis"
    /\ IF route = "court" THEN c.court ELSE (c.court \/ c.law)

VARIABLES passed, refused, seen
vars == <<passed, refused, seen>>

Init == passed = {} /\ refused = {} /\ seen = 0

Request(route, c) ==
    /\ seen < 3
    /\ seen' = seen + 1
    /\ IF Gate(route, c)
          THEN passed' = passed \cup {<<route, c>>} /\ refused' = refused
          ELSE refused' = refused \cup {<<route, c>>} /\ passed' = passed

Done == seen = 3 /\ UNCHANGED vars   \* the bound reached: rest
Next == Done \/ \E route \in Routes, c \in Claims : Request(route, c)
Spec == Init /\ [][Next]_vars

\* P-GOVGATE-01: a court-order route was passed only with a Polis court order.
CourtNeedsCourtOrder == \A p \in passed : p[1] = "court" => (p[2].iss = "polis" /\ p[2].court)
\* P-GOVGATE-02: a law route passed with a law or a court order; one with neither never passed,
\* and every Polis request carrying a law on a law route did pass (the fixed bug).
LawRouteNeedsAuthority == \A p \in passed : p[1] = "law" => (p[2].court \/ p[2].law)
LawPasses == \A r \in refused : ~(r[1] = "law" /\ r[2].iss = "polis" /\ r[2].law)
\* P-GOVGATE-03: nothing passed that the Polis did not issue.
OnlyPolis == \A p \in passed : p[2].iss = "polis"
TypeOK == passed \subseteq (Routes \X Claims) /\ refused \subseteq (Routes \X Claims) /\ passed \cap refused = {}
=============================================================================
