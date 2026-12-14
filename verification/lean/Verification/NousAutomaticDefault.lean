namespace Verification.NousAutomaticDefault

inductive Mode where
  | automatic | confirm | orders
  deriving DecidableEq

structure Policy where
  mode : Mode
  configured : Bool
  revision : Nat
  paused : Bool
  research : Option Bool
  topic : Option String
  approval : Bool
  order : Bool
  deriving DecidableEq

private def isAutomatic (p : Policy) : Prop :=
  p.configured = true ∧ p.mode = .automatic ∧ p.approval = false ∧ p.order = false

instance (p : Policy) : Decidable (isAutomatic p) := by
  unfold isAutomatic
  infer_instance

def fresh : Policy := ⟨.automatic, true, 0, false, none, none, false, false⟩

def migrate (maximum : Nat) (p : Policy) : Option Policy :=
  if isAutomatic p then some p
  else if p.revision < maximum then
    some { p with mode := .automatic, configured := true, revision := p.revision + 1,
                  approval := false, order := false }
  else none

-- P-NAUTO-09
theorem freshStartsAutomatic : isAutomatic fresh ∧ fresh.revision = 0 := by
  decide

theorem successfulOpenIsAutomatic (maximum : Nat) (p next : Policy)
    (opened : migrate maximum p = some next) : isAutomatic next := by
  unfold migrate at opened
  split at opened
  · cases opened
    assumption
  · split at opened
    · cases opened
      exact ⟨rfl, rfl, rfl, rfl⟩
    · contradiction

theorem migrationPreservesPauseAndResearch (maximum : Nat) (p next : Policy)
    (opened : migrate maximum p = some next) :
    next.paused = p.paused ∧ next.research = p.research ∧ next.topic = p.topic := by
  unfold migrate at opened
  split at opened
  · cases opened
    exact ⟨rfl, rfl, rfl⟩
  · split at opened
    · cases opened
      exact ⟨rfl, rfl, rfl⟩
    · contradiction

theorem migrationFencesLegacyAuthority (maximum : Nat) (p next : Policy)
    (legacy : ¬ isAutomatic p) (opened : migrate maximum p = some next) :
    next.revision = p.revision + 1 ∧ next.approval = false ∧ next.order = false := by
  unfold migrate at opened
  simp [legacy] at opened
  rcases opened with ⟨_, rfl⟩
  exact ⟨rfl, rfl, rfl⟩

theorem reopeningIsIdempotent (maximum : Nat) (p next : Policy)
    (opened : migrate maximum p = some next) : migrate maximum next = some next := by
  have ready := successfulOpenIsAutomatic maximum p next opened
  simp [migrate, ready]

theorem revisionOverflowFailsClosed (maximum : Nat) (p : Policy)
    (legacy : ¬ isAutomatic p) (overflow : maximum ≤ p.revision) : migrate maximum p = none := by
  simp [migrate, legacy, Nat.not_lt.mpr overflow]

#print axioms freshStartsAutomatic
#print axioms successfulOpenIsAutomatic
#print axioms migrationPreservesPauseAndResearch
#print axioms migrationFencesLegacyAuthority
#print axioms reopeningIsIdempotent
#print axioms revisionOverflowFailsClosed

end Verification.NousAutomaticDefault
