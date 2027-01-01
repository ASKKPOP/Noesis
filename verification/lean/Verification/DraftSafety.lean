namespace DraftSafety

-- The classifier receives lowercased tokens split at non-alphanumeric characters.
def firstPerson : List String :=
  ["i", "me", "my", "mine", "myself", "we", "us", "our", "ours", "ourselves"]

inductive Kind where
  | ordinary
  | legacyDraft
  | unverifiedDraft
  deriving DecidableEq

def classify (current fresh : Bool) (tokens : List String) : Option Kind :=
  if current && fresh && !(tokens.any (fun t => firstPerson.contains t))
  then some .unverifiedDraft else none

def factual (entries : List Kind) := entries.filter (fun kind => kind == .ordinary)

-- P-DRAFTSAFE-01
theorem admissionIff (current fresh : Bool) (tokens : List String) :
    classify current fresh tokens = some .unverifiedDraft ↔
      current = true ∧ fresh = true ∧ ∀ t ∈ tokens, t ∉ firstPerson := by
  simp [classify, List.any_eq_true, and_assoc]

theorem rejectFirstPerson (current fresh : Bool) (tokens : List String) (word : String)
    (h : word ∈ tokens) (p : word ∈ firstPerson) : classify current fresh tokens = none := by
  simp [classify]
  exact fun _ _ => ⟨word, h, p⟩

theorem onlyOrdinary (entries : List Kind) (k : Kind) :
    k ∈ factual entries ↔ k ∈ entries ∧ k = .ordinary := by
  simp [factual]

#print axioms admissionIff
#print axioms rejectFirstPerson
#print axioms onlyOrdinary
end DraftSafety
