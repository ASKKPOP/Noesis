namespace DesktopGridSelection

inductive Grid where
  | genesis | moon | mars
  deriving DecidableEq

inductive Action where
  | select (grid : Grid)
  | navigate

def step (current : Grid) : Action → Grid
  | .select grid => grid
  | .navigate => current

def hasCivicSections : Grid → Bool
  | .genesis => true
  | _ => false

-- P-MACGRID-01
theorem selection_and_civic_sections (current chosen : Grid) :
    step (step current (.select chosen)) .navigate = chosen ∧
    (hasCivicSections (step (step current (.select chosen)) .navigate) = true ↔
      chosen = .genesis) := by
  cases chosen <;> simp [step, hasCivicSections]

#print axioms selection_and_civic_sections
end DesktopGridSelection
