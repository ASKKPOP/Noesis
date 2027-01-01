namespace AutoSkill

structure Scope where
  owner : String
  goal : String
  revision : Nat
  deriving DecidableEq

-- A receipt represents a successful join with a local notebook save.
structure Receipt where
  scope : Scope
  tick : Int

def supported (scope : Scope) (rows : List Receipt) : Prop :=
  ∃ a ∈ rows, ∃ b ∈ rows, a.scope = scope ∧ b.scope = scope ∧ a.tick ≠ b.tick

inductive Skill where
  | manual (body : String)
  | notebookReview

structure Library where
  slot : Option Skill
  full : Bool
  acquired : Bool

noncomputable def acquire (scope : Scope) (rows : List Receipt) (lib : Library) : Library := by
  classical
  exact if lib.acquired = false ∧ lib.full = false ∧ lib.slot = none ∧ supported scope rows
    then { lib with slot := some .notebookReview, acquired := true }
    else lib

-- P-AUTOSKILL-01
theorem createdIff (s : Scope) (rows : List Receipt) (l : Library) :
    acquire s rows l ≠ l ↔
      l.acquired = false ∧ l.full = false ∧ l.slot = none ∧ supported s rows := by
  unfold acquire
  split
  · next h =>
    refine iff_of_true ?_ h
    intro eq
    have := congrArg Library.acquired eq
    simp [h.1] at this
  · simp_all

theorem fixedWorkflow (s : Scope) (rows : List Receipt) (l : Library)
    (h : acquire s rows l ≠ l) :
    (acquire s rows l).slot = some .notebookReview ∧ (acquire s rows l).acquired = true := by
  simp [acquire, (createdIff s rows l).mp h]

theorem deletionRespected (s : Scope) (rows : List Receipt) (l : Library)
    (h : l.acquired = true) :
    acquire s rows { l with slot := none } = { l with slot := none } := by
  simp [acquire, h]

#print axioms createdIff
#print axioms fixedWorkflow
#print axioms deletionRespected
end AutoSkill
