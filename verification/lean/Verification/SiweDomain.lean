/-
Model of siweDomainAllowed (grid/src/api/portal/auth.ts, D-SEC-11, 2026-12-01): a wallet sign-in message
is accepted only when its (normalised) domain is exactly one of the configured sites.
P-SIWE-01. Normalisation (trim, lower case) is the property tests'; here a domain is already normalised.
Nothing is bounded.
-/
namespace SiweDomain

def allowed (list : List String) (d : String) : Bool := list.contains d

theorem accepted_is_listed (list : List String) (d : String) (h : allowed list d = true) : d ∈ list := by
  simpa [allowed] using h

theorem unlisted_refused (list : List String) (d : String) (h : d ∉ list) : allowed list d = false := by
  simpa [allowed] using h

/-- A look-alike that ends with a listed site but is not itself listed is refused. -/
theorem lookalike_refused : allowed ["noesiis.com", "portal.noesiis.com", "system.noesiis.com"] "noesiis.com.evil.example" = false := by
  decide

end SiweDomain

#print axioms SiweDomain.accepted_is_listed
#print axioms SiweDomain.unlisted_refused
#print axioms SiweDomain.lookalike_refused
