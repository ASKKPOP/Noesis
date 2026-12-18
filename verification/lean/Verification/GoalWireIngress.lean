namespace GoalWireIngress

inductive ActionType where
  | move | speak | unknown | malformed
  deriving DecidableEq, Repr

inductive Mode where
  | direct | replay
  deriving DecidableEq, Repr

structure Row where
  actual : ActionType
  claim : ActionType
  deriving DecidableEq, Repr

def known (a : ActionType) : Bool :=
  match a with
  | .move | .speak => true
  | _ => false

def valid (mode : Mode) (row : Row) : Bool :=
  known row.actual && (mode == .direct || row.actual == row.claim)

def preflight (mode : Mode) (batch : List Row) : Option (List Row) :=
  if batch.all (valid mode) then some batch else none

-- An invalid row either has an absent/unknown discriminant or has a mismatched replay claim.
def invalid (mode : Mode) (row : Row) : Prop :=
  (row.actual = .unknown ∨ row.actual = .malformed) ∨
  (mode = .replay ∧ row.actual ≠ row.claim)

theorem invalid_iff (mode : Mode) (row : Row) :
    valid mode row = false ↔ invalid mode row := by
  cases mode <;> cases row with
  | mk actual claim =>
    cases actual <;> cases claim <;> simp [valid, known, invalid]

-- P-GOALINGRESS-01
theorem invalid_rejects (mode : Mode) (batch : List Row) (row : Row)
    (mem : row ∈ batch) (bad : invalid mode row) :
    preflight mode batch = none := by
  have h := (invalid_iff mode row).mpr bad
  have allFalse : batch.all (valid mode) = false := by
    cases e : batch.all (valid mode)
    · rfl
    · have t := List.all_eq_true.mp e row mem
      simp [h] at t
  simp [preflight, allFalse]

-- P-GOALINGRESS-02
theorem valid_batch_unchanged (mode : Mode) (batch : List Row)
    (validRows : ∀ row ∈ batch, ¬ invalid mode row) :
    preflight mode batch = some batch := by
  have allTrue : batch.all (valid mode) = true := by
    apply List.all_eq_true.mpr
    intro row mem
    cases e : valid mode row
    · exact False.elim (validRows row mem ((invalid_iff mode row).mp e))
    · rfl
  simp [preflight, allTrue]

#print axioms invalid_rejects
#print axioms valid_batch_unchanged
end GoalWireIngress
