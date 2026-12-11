/-
  P-MYNOUS-01 — My Nous page view state (audit B4, 2026-12-10).
  Model of `classifyMyNous` in `dashboard/src/lib/my-nous-state.ts`.

  My Nous reads the same canonical ownership source as Portal Home (`GET /api/v1/portal/me/overview`:
  sponsored Nous + registrations), with a legacy `human_owner` fallback. A person whose Nous appears
  on Home, or who has a pending/filed registration, never sees the "You don't have a Nous yet" empty
  screen.
-/
namespace MyNousState

inductive ViewKind where
  | owned
  | legacy
  | pending
  | empty
  deriving DecidableEq, Repr

/-- `ownedCount`: overview.nous.length; `hasLegacy`: legacy human/me/nous != null; `regCount`: overview.registrations.length. -/
def classify (ownedCount : Nat) (hasLegacy : Bool) (regCount : Nat) : ViewKind :=
  if ownedCount > 0 then .owned
  else if hasLegacy then .legacy
  else if regCount > 0 then .pending
  else .empty

/-- P-MYNOUS-01: My Nous shows the empty screen if and only if owned Nous, legacy Nous, and registrations are all absent. -/
theorem empty_iff (ownedCount : Nat) (hasLegacy : Bool) (regCount : Nat) :
    classify ownedCount hasLegacy regCount = .empty ↔
      ownedCount = 0 ∧ hasLegacy = false ∧ regCount = 0 := by
  unfold classify
  cases hasLegacy <;> by_cases h1 : ownedCount > 0 <;> by_cases h2 : regCount > 0 <;> simp [h1, h2] <;> omega

/-- P-MYNOUS-01: whenever Home has at least one owned Nous, My Nous renders `.owned` (never `.empty` or `.pending`). -/
theorem owned_wins (ownedCount : Nat) (hasLegacy : Bool) (regCount : Nat) (h : ownedCount > 0) :
    classify ownedCount hasLegacy regCount = .owned := by
  simp [classify, h]

/-- P-MYNOUS-01: when a registration exists and no Nous is owned yet, My Nous renders `.pending` (never `.empty`). -/
theorem pending_not_empty (regCount : Nat) (h : regCount > 0) :
    classify 0 false regCount = .pending := by
  simp [classify, h]

/-- P-MYNOUS-01: a legacy `human_owner` Nous is preserved when no sponsored Nous is listed yet. -/
theorem legacy_preserved (regCount : Nat) :
    classify 0 true regCount = .legacy := by
  simp [classify]

end MyNousState

#print axioms MyNousState.empty_iff
#print axioms MyNousState.owned_wins
#print axioms MyNousState.pending_not_empty
#print axioms MyNousState.legacy_preserved
