namespace GoalProposalList

inductive Phase where
  | openPhase | reveal | invalid
  deriving DecidableEq, Repr

structure Row where
  id : Nat
  phase : Phase
  object : Bool
  deriving DecidableEq, Repr

def validRow (row : Row) : Bool :=
  row.object && row.id > 0 && row.phase != .invalid

def valid (envelope : Bool) (rows : List Row) : Bool :=
  envelope && rows.all validRow && decide ((rows.map Row.id).Nodup)

inductive Outcome where
  | unread | retain | reveal | absent
  deriving DecidableEq, Repr

def observe (envelope : Bool) (rows : List Row) (target : Nat) : Outcome :=
  if valid envelope rows then
    match rows.find? (fun row => row.id == target) with
    | some row => if row.phase == .reveal then .reveal else .retain
    | none => .absent
  else .unread

-- P-GOALLIST-01
theorem invalid_retained (envelope : Bool) (rows : List Row) (target : Nat)
    (h : valid envelope rows = false) : observe envelope rows target = .unread := by
  simp [observe, h]

theorem missing_target (rows : List Row) (target : Nat)
    (h : valid true rows = true)
    (none : rows.find? (fun row => row.id == target) = Option.none) :
    observe true rows target = .absent := by
  simp [observe, h, none]

theorem exact_reveal (rows : List Row) (target : Nat) (row : Row)
    (h : valid true rows = true)
    (found : rows.find? (fun row => row.id == target) = some row)
    (phase : row.phase = .reveal) : observe true rows target = .reveal := by
  simp [observe, h, found, phase]

#print axioms invalid_retained
#print axioms missing_target
#print axioms exact_reveal
end GoalProposalList
