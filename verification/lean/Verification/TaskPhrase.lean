import Verification.IntentPlan

namespace TaskPhrase
open IntentPlan

inductive Form where
  | find | lookFor | verify | checkThat

def action : Form → String
  | .find | .lookFor => "find"
  | .verify | .checkThat => "verify"

-- The parser has separated the surface wording from ordered target qualifiers.
def parse (f : Form) (qs : List String) (original : String) : Proposal :=
  ⟨action f, qs, original⟩

-- P-INTENT-23
theorem equivalentPhrase (f g : Form) (qs : List String) (x y : String)
    (same : action f = action g) :
    plan false [] [parse f qs x, parse g qs y] = [parse f qs x] := by
  simp [plan, fresh, key, parse, same]

theorem preserveDistinct (f : Form) (q r : List String) (x y : String) (diff : q ≠ r) :
    plan false [] [parse f q x, parse f r y] = [parse f q x, parse f r y] := by
  simp [plan, fresh, key, parse, Ne.symm diff]

theorem recentSuppressed (f g : Form) (qs : List String) (x y : String)
    (same : action f = action g) (history : List Proposal) :
    plan false (parse f qs x :: history) [parse g qs y] = [] := by
  simp [plan, fresh, key, parse, same]

#print axioms equivalentPhrase
#print axioms preserveDistinct
#print axioms recentSuppressed
end TaskPhrase
