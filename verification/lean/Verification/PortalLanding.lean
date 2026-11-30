/-
Model of `tierFromMe` in `dashboard/src/lib/portal-session-tier.ts` (P-LANDING-01): the Portal
front page's visitor tier follows the Grid's /me answer. `none` = no answer; `some (ok, civic)` =
an answer, `ok` when its status is 200, `civic` when it carries a non-empty Civic-DID.
Nothing is bounded.
-/
namespace PortalLanding

inductive Tier where
  | anonymous | humanVisitor | civicMember
  deriving DecidableEq

def tierFromMe : Option (Bool × Bool) → Tier
  | none => .anonymous
  | some (false, _) => .anonymous
  | some (true, true) => .civicMember
  | some (true, false) => .humanVisitor

/-- Only a 200 answer can sign anyone in: no answer, or any other status, is anonymous. -/
theorem not_ok_anonymous (c : Bool) : tierFromMe (some (false, c)) = .anonymous := rfl
theorem none_anonymous : tierFromMe none = .anonymous := rfl

/-- A signed-in person is offered "Sign up" never: a 200 answer is never anonymous. -/
theorem ok_not_anonymous (c : Bool) : tierFromMe (some (true, c)) ≠ .anonymous := by
  cases c <;> simp [tierFromMe]

/-- Citizen exactly when the answer is 200 and carries a Civic-DID. -/
theorem civic_iff (m : Option (Bool × Bool)) : tierFromMe m = .civicMember ↔ m = some (true, true) := by
  rcases m with _ | ⟨ok, c⟩
  · simp [tierFromMe]
  · cases ok <;> cases c <;> simp [tierFromMe]

end PortalLanding

#print axioms PortalLanding.not_ok_anonymous
#print axioms PortalLanding.none_anonymous
#print axioms PortalLanding.ok_not_anonymous
#print axioms PortalLanding.civic_iff
