namespace Verification.GenesisWorkshop

inductive Face where
  | slash | backslash
deriving DecidableEq

abbrev Layout := Face × Face × Face

def initial : Layout := (.backslash, .backslash, .slash)
def winning : Layout := (.slash, .slash, .backslash)

inductive Direction where
  | east | west | north | south
deriving DecidableEq

def reflect : Face → Direction → Direction
  | .slash, .east => .north
  | .slash, .west => .south
  | .slash, .north => .east
  | .slash, .south => .west
  | .backslash, .east => .south
  | .backslash, .west => .north
  | .backslash, .north => .west
  | .backslash, .south => .east

-- TLA+ traces individual cells. Lean uses the straight runs between mirrors,
-- where incoming headings are fixed by the locations of those mirrors.
inductive Stop where
  | first | second | third | lamp | exit
deriving DecidableEq

def nextStop (m : Layout) : Stop → Stop
  | .first => if reflect m.1 .east = .north then .second else .exit
  | .second => if reflect m.2.1 .north = .east then .third else .exit
  | .third => if reflect m.2.2 .east = .south then .lamp else .exit
  | .lamp => .lamp
  | .exit => .exit

def flight (m : Layout) : Stop :=
  nextStop m (nextStop m (nextStop m .first))

def flip : Face → Face
  | .slash => .backslash
  | .backslash => .slash

inductive Mirror where
  | first | second | third

def turn (m : Layout) : Mirror → Layout
  | .first => (flip m.1, m.2.1, m.2.2)
  | .second => (m.1, flip m.2.1, m.2.2)
  | .third => (m.1, m.2.1, flip m.2.2)

def reset (_ : Layout) : Layout := initial

-- P-WORKSHOP-01. Every layout ends at the lamp or room boundary.
theorem beam_terminates (m : Layout) : flight m = .lamp ∨ flight m = .exit := by
  rcases m with ⟨a, b, c⟩
  cases a <;> cases b <;> cases c <;> decide

theorem lamp_iff_winning_layout (m : Layout) : flight m = .lamp ↔ m = winning := by
  rcases m with ⟨a, b, c⟩
  cases a <;> cases b <;> cases c <;> decide

theorem turn_twice (m : Layout) (i : Mirror) : turn (turn m i) i = m := by
  rcases m with ⟨a, b, c⟩
  cases i <;> cases a <;> cases b <;> cases c <;> rfl

theorem reset_opening (m : Layout) : reset m = initial ∧ flight (reset m) = .exit := by
  constructor
  · rfl
  · change flight initial = .exit
    decide

theorem winning_layout_reachable : turn (turn (turn initial .first) .second) .third = winning := by
  rfl

theorem near_miss_exits : flight (.slash, .slash, .slash) = .exit := by
  decide

#print axioms beam_terminates
#print axioms lamp_iff_winning_layout
#print axioms turn_twice
#print axioms reset_opening
#print axioms winning_layout_reachable
#print axioms near_miss_exits

end Verification.GenesisWorkshop
