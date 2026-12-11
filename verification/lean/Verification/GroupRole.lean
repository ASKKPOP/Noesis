/-
  P-GROUPROLE-01 — Group membership role guard (`resolveJoinRole` in
  `grid/src/economy/group-store.ts` and `validRoles` in `grid/src/integration/nous-runner.ts`).

  A Group has three roles with strict rank order:
    affiliate (0) < member (1) < founder (2)

  Self-joining never grants `founder`, and re-joining never raises an existing member's role.
-/
namespace GroupRole

inductive Role where
  | affiliate
  | member
  | founder
  deriving DecidableEq, Repr

def rank : Role → Nat
  | .affiliate => 0
  | .member => 1
  | .founder => 2

inductive JoinResult where
  | ok (effective : Role)
  | forbidden
  | upgradeForbidden
  deriving DecidableEq, Repr

/-- Model of `resolveJoinRole(requested, existing)` in `grid/src/economy/group-store.ts`. -/
def resolveJoinRole (requested : Role) (existing : Option Role) : JoinResult :=
  match requested with
  | .founder => .forbidden
  | _ =>
    match existing with
    | none => .ok requested
    | some cur =>
      if rank requested > rank cur then .upgradeForbidden
      else .ok cur

/-- P-GROUPROLE-01: requesting `founder` is always rejected, regardless of existing membership. -/
theorem founder_always_rejected (existing : Option Role) :
    resolveJoinRole .founder existing = .forbidden := by
  rfl

/-- P-GROUPROLE-01: requesting a role strictly higher than an existing role is always rejected. -/
theorem upgrade_always_rejected (req cur : Role) (hNotFounder : req ≠ .founder) (hUp : rank req > rank cur) :
    resolveJoinRole req (some cur) = .upgradeForbidden := by
  cases req with
  | founder => exact absurd rfl hNotFounder
  | member => simp [resolveJoinRole, hUp]
  | affiliate => simp [resolveJoinRole, hUp]

/-- P-GROUPROLE-01: a fresh join (no existing role) never produces `founder`. -/
theorem fresh_join_never_founder (req : Role) :
    resolveJoinRole req none ≠ .ok .founder := by
  cases req <;> decide

/-- P-GROUPROLE-01: a non-founder can never become `founder` through `resolveJoinRole`. -/
theorem join_never_creates_founder (req : Role) (existing : Option Role)
    (hNotAlready : existing ≠ some .founder) :
    resolveJoinRole req existing ≠ .ok .founder := by
  cases req <;> cases existing with
  | none => decide
  | some cur =>
    cases cur <;> simp [resolveJoinRole, rank] at hNotAlready ⊢

/-- P-GROUPROLE-01: any accepted join on an existing member preserves the exact existing role (rank never rises). -/
theorem rejoin_preserves_role (req cur eff : Role)
    (h : resolveJoinRole req (some cur) = .ok eff) :
    eff = cur ∧ rank eff ≤ rank cur := by
  cases req <;> cases cur <;> simp [resolveJoinRole, rank] at h <;> subst h <;> simp [rank]

end GroupRole

#print axioms GroupRole.founder_always_rejected
#print axioms GroupRole.upgrade_always_rejected
#print axioms GroupRole.fresh_join_never_founder
#print axioms GroupRole.join_never_creates_founder
#print axioms GroupRole.rejoin_preserves_role
