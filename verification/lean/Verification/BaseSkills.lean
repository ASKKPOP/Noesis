namespace BaseSkills

-- An existing entry retains both its enabled flag and arbitrary saved content.
abbrev Entry := Option (Bool × String)

def visit (complete : Bool) (content : String) (entry : Entry) : Entry :=
  if complete then entry else entry.orElse (fun _ => some (true, content))

-- P-BASESKILL-01: any partial pass followed by a full pass has the same result.
theorem firstSeed (content : String) (entry : Entry) (visitedBeforeCrash : Bool) :
    visit false content (if visitedBeforeCrash then visit false content entry else entry) =
      match entry with
      | none => some (true, content)
      | some saved => some saved := by
  cases visitedBeforeCrash <;> cases entry <;> rfl

-- P-BASESKILL-02: even a removed entry stays absent.
theorem keepChoices (content : String) (entry : Entry) :
    visit true content entry = entry := by
  rfl

end BaseSkills
