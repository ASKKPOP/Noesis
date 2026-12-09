/-
Model of the government_only gate (2026-12-09).

  grid/src/civic-registry/government-session.ts   `polisGate` (and `isCourtOrderRoute`)
  grid/src/api/server.ts                          the onRequest hook that calls it

A session's claims are its issuer and whether it carries a court order and a law; a route is a
court-order route or a law route. The route table and the raw-path matching are the property
test's job; here a route is its kind. Nothing here is bounded.
-/
namespace PolisGate

inductive Issuer | polis | operator | other
  deriving DecidableEq, Repr

inductive Route | court | law
  deriving DecidableEq, Repr

structure Claims where
  iss   : Issuer
  court : Bool
  law   : Bool

def gate (r : Route) (c : Claims) : Bool :=
  c.iss == .polis && (match r with
    | .court => c.court
    | .law   => c.court || c.law)

/-- P-GOVGATE-01: a court-order route passes only a Polis court order. -/
theorem court_needs_court_order (c : Claims) (h : gate .court c = true) : c.iss = .polis ∧ c.court = true := by
  cases c with
  | mk iss court law => cases iss <;> simp_all [gate]

/-- P-GOVGATE-01: a law alone never opens a court-order route. -/
theorem law_never_opens_court (law : Bool) : gate .court ⟨.polis, false, law⟩ = false := by
  cases law <;> rfl

/-- P-GOVGATE-02: a Polis law opens every law route (the bug fixed: /irs/disburse). -/
theorem law_opens_law_route (court : Bool) : gate .law ⟨.polis, court, true⟩ = true := by
  cases court <;> rfl

/-- P-GOVGATE-02: a law route passes only with a law or a court order. -/
theorem law_route_needs_authority (c : Claims) (h : gate .law c = true) : c.court = true ∨ c.law = true := by
  cases c with
  | mk iss court law => cases iss <;> cases court <;> cases law <;> simp_all [gate]

/-- P-GOVGATE-03: nothing passes that the Polis did not issue. -/
theorem only_polis (r : Route) (c : Claims) (h : gate r c = true) : c.iss = .polis := by
  cases c with
  | mk iss court law => cases iss <;> cases r <;> simp_all [gate]

/-- A court order opens every route: the court routes never got weaker than before. -/
theorem court_order_opens_all (r : Route) (law : Bool) : gate r ⟨.polis, true, law⟩ = true := by
  cases r <;> cases law <;> rfl

end PolisGate
