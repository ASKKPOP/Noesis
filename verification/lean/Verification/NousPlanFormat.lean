namespace NousPlanFormat

inductive Format where
  | json
  | schema (value : String)
  deriving DecidableEq

def select (jsonMode localSchema : Bool) (requested : Option String) : Option Format :=
  if jsonMode then
    if localSchema then some (requested.map Format.schema |>.getD Format.json)
    else some Format.json
  else none

-- P-NAUTO-08
theorem structured_format_requires_local_json (enabled localSchema : Bool) (requested : Option String)
    (value : String) (sent : select enabled localSchema requested = some (.schema value)) :
    enabled = true ∧ localSchema = true ∧ requested = some value := by
  cases enabled <;> cases localSchema <;> cases requested <;> simp_all [select]

#print axioms structured_format_requires_local_json
end NousPlanFormat
