/-
A visitor's Nous is filed for Portal registration (operator 2026-12-05). P-NFILE-01..03.

  grid/src/api/routes/portal-nous-registration.ts  the filing route's checks, in order
  grid/src/integration/first-act-place.ts          `placeDecision` (FirstActPlace.decide_)

Statements about this model; grid/test/api/portal-nous-filing.property.test.ts runs the real route.
-/
import Verification.FirstActPlace

namespace VisitorFiling

open FirstActPlace (Record Decision decide_)

/-- What the filing route knows about one request. -/
structure Facts where
  wellFormed : Bool   -- the DID is a Nous or founding DID
  goodKey    : Bool   -- a 43-char base64url Ed25519 key
  owns       : Bool   -- nous_sponsors pairs the filer and the Nous
  founding   : Bool   -- sophia | hermes | themis
  operator   : Bool   -- the filer is on the operator allowlist
  citizen    : Bool   -- the filer holds an active Civic-DID
  nousCivic  : Bool   -- the Nous already holds a Civic-DID
  liveReg    : Bool   -- a registration for the Nous is still live

inductive Answer where
  | unknownNous | badKey | notOwner | foundingOperatorOnly | civicRequired
  | alreadyRegistered | registrationExists | accepted
  deriving DecidableEq

/-- The route's checks in order. `_r`, the Grid registry record, is not consulted (the fix). -/
def file (f : Facts) (_r : Record) : Answer :=
  if !f.wellFormed then .unknownNous
  else if !f.goodKey then .badKey
  else if !f.owns then .notOwner
  else if f.founding && !f.operator then .foundingOperatorOnly
  else if !f.citizen then .civicRequired
  else if f.nousCivic then .alreadyRegistered
  else if f.liveReg then .registrationExists
  else .accepted

/-- The old route: a Nous with no registry record was refused as unknown. -/
def fileOld (f : Facts) (r : Record) : Answer :=
  if r = .none then .unknownNous else file f r

/-- P-NFILE-01: the answer does not depend on what the Grid registry holds. -/
theorem registry_irrelevant (f : Facts) (r s : Record) : file f r = file f s := rfl

/-- P-NFILE-01: a filing is accepted exactly when every check passes. -/
theorem accepted_iff (f : Facts) (r : Record) :
    file f r = .accepted ↔
      (f.wellFormed = true ∧ f.goodKey = true ∧ f.owns = true ∧ (f.founding = true → f.operator = true) ∧
       f.citizen = true ∧ f.nousCivic = false ∧ f.liveReg = false) := by
  cases f with
  | mk w k o fo op c n l =>
    cases w <;> cases k <;> cases o <;> cases fo <;> cases op <;> cases c <;> cases n <;> cases l <;>
      simp [file]

/-- P-NFILE-02: a founding Nous is never accepted from a non-operator. -/
theorem founding_needs_operator (f : Facts) (r : Record) (hf : f.founding = true) (ho : f.operator = false) :
    file f r ≠ .accepted := by
  intro h
  have := (accepted_iff f r).mp h
  simp_all

/-- P-NFILE-03: a visitor's new Nous (no record), filed cleanly, is accepted, and once its
Civic-DID is issued its first act is owed a new place. -/
theorem visitor_new_nous_joins (f : Facts) (hw : f.wellFormed = true) (hk : f.goodKey = true)
    (ho : f.owns = true) (hfo : f.founding = false) (hc : f.citizen = true)
    (hn : f.nousCivic = false) (hl : f.liveReg = false) :
    file f .none = .accepted ∧ decide_ true .none = .spawn := by
  refine ⟨(accepted_iff f .none).mpr ⟨hw, hk, ho, by simp [hfo], hc, hn, hl⟩, rfl⟩

/-- The old route could never accept that Nous: the bug this fix removes. -/
theorem old_route_blocked_visitor (f : Facts) : fileOld f .none ≠ .accepted := by
  simp [fileOld]

end VisitorFiling
