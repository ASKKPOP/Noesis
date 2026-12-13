namespace Verification.GenesisReference

def genesis : String := "genesis"
def reference : String := "genesis-battery-sources-2026-12-13"

def detail (grid id : String) : Option String :=
  if grid = genesis ∧ id = reference then some reference else none

-- P-GENREF-01
theorem reservedDetailRequiresGenesis (grid id : String) :
    detail grid id = some reference ↔ grid = genesis ∧ id = reference := by
  by_cases exactRequest : grid = genesis ∧ id = reference
  · simp [detail, exactRequest]
  · simp [detail, exactRequest]

def page (referenceMatches : Bool) (civicRows : List String) (limit offset : Nat) : List String :=
  if referenceMatches then
    if offset = 0 then reference :: civicRows.take (limit - 1)
    else (civicRows.drop (offset - 1)).take limit
  else (civicRows.drop offset).take limit

def combined (referenceMatches : Bool) (civicRows : List String) : List String :=
  if referenceMatches then reference :: civicRows else civicRows

-- P-GENREF-02
theorem pageAgreesWithCombinedList (referenceMatches : Bool) (civicRows : List String)
    (limit offset : Nat) (positive : 0 < limit) :
    page referenceMatches civicRows limit offset =
      ((combined referenceMatches civicRows).drop offset).take limit := by
  cases limit with
  | zero => exact False.elim (Nat.not_lt_zero 0 positive)
  | succ limit => cases referenceMatches <;> cases offset <;> simp [page, combined]

def referenceMatchesQuery (inGenesis categoryMatches titleMatches topicMatches : Bool) : Bool :=
  inGenesis && categoryMatches && (titleMatches || topicMatches)

-- P-GENREF-03
theorem matchesTitleOrTopicWithinGrid (inGenesis categoryMatches titleMatches topicMatches : Bool) :
    referenceMatchesQuery inGenesis categoryMatches titleMatches topicMatches = true ↔
      inGenesis = true ∧ categoryMatches = true ∧ (titleMatches = true ∨ topicMatches = true) := by
  cases inGenesis <;> cases categoryMatches <;> cases titleMatches <;> cases topicMatches <;>
    simp [referenceMatchesQuery]

#print axioms reservedDetailRequiresGenesis
#print axioms pageAgreesWithCombinedList
#print axioms matchesTitleOrTopicWithinGrid

end Verification.GenesisReference
