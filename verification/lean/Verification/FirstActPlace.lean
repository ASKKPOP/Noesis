/-
A citizen Nous's place on its first act (operator 2026-12-04). P-PLACE-01..03.

  grid/src/integration/first-act-place.ts  `placeDecision`, the check-and-create step

Statements about this model; grid/test/integration/first-act-place.property.test.ts runs the real
launcher, coordinator and runners.
-/

namespace FirstActPlace

inductive Record where
  | none | active | suspended | exiled | deleted
  deriving DecidableEq

inductive Decision where
  | refuse | runner | spawn
  deriving DecidableEq

/-- `placeDecision`: `citizen` = an active Civic-DID held by a Nous existence-DID. -/
def decide_ (citizen : Bool) (r : Record) : Decision :=
  if citizen then
    match r with
    | .none => .spawn
    | .active => .runner
    | _ => .refuse
  else .refuse

/-- P-PLACE-01: anything is given only to a citizen Nous with no record or an active one. -/
theorem only_the_owed (c : Bool) (r : Record) (h : decide_ c r ≠ .refuse) :
    c = true ∧ (r = .none ∨ r = .active) := by
  cases c <;> cases r <;> simp_all [decide_]

/-- P-PLACE-03: a deleted Nous is given nothing, whoever asks. -/
theorem deleted_gets_nothing (c : Bool) : decide_ c .deleted = .refuse := by
  cases c <;> rfl

/-- One check-and-create step: the record after it, and how many registrations it made. -/
def step (citizen : Bool) (r : Record) : Record × Nat :=
  match decide_ citizen r with
  | .spawn => (.active, 1)
  | _ => (r, 0)

/-- Any number of first acts, one after another (the step has no await in it). -/
def run : List Bool → Record → Record × Nat
  | [], r => (r, 0)
  | c :: cs, r => ((run cs (step c r).1).1, (step c r).2 + (run cs (step c r).1).2)

theorem registered_never_again (cs : List Bool) (r : Record) (h : r ≠ .none) :
    run cs r = (r, 0) := by
  induction cs with
  | nil => rfl
  | cons c cs ih =>
    have s : step c r = (r, 0) := by cases c <;> cases r <;> simp_all [step, decide_]
    simp [run, s, ih]

/-- P-PLACE-02: however many first acts, a Nous is registered at most once. -/
theorem at_most_once (cs : List Bool) (r : Record) : (run cs r).2 ≤ 1 := by
  induction cs generalizing r with
  | nil => simp [run]
  | cons c cs ih =>
    by_cases hs : decide_ c r = .spawn
    · have s : step c r = (.active, 1) := by simp [step, hs]
      have rest : run cs .active = (.active, 0) := registered_never_again cs .active (by decide)
      simp [run, s, rest]
    · have s : step c r = (r, 0) := by
        unfold step
        split
        · rename_i h; exact absurd h hs
        · rfl
      simp [run, s, ih]

end FirstActPlace
