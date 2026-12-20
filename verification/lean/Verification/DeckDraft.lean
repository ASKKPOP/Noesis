namespace DeckDraft
-- P-DECKDRAFT-01: local independent decision over a bounded lawful projection.
def candidate (lawful actual independent : Bool) : Bool := lawful && actual && independent
theorem draft_source (l a i : Bool) (h : candidate l a i = true) :
    l = true ∧ a = true ∧ i = true := by
  simp [candidate, Bool.and_assoc] at h
  exact h
-- P-DECKDRAFT-02: exact independent draft and current owner disclosure only.
def approved (draft owner exact current : Bool) : Bool := draft && owner && exact && current
theorem disclosure_bound (d o e c : Bool) (h : approved d o e c = true) :
    d = true ∧ o = true ∧ e = true ∧ c = true := by
  simp [approved, Bool.and_assoc] at h
  exact h
-- P-DECKDRAFT-03: retry requires exact absence and current projection.
def retry (pending absent fresh current : Bool) : Bool := pending && absent && fresh && current
theorem retry_bound (p a f c : Bool) (h : retry p a f c = true) :
    p = true ∧ a = true ∧ f = true ∧ c = true := by
  simp [retry, Bool.and_assoc] at h
  exact h
def receipt (operation caller source result : Bool) : Bool := operation && caller && source && result
theorem receipt_bound (o c s r : Bool) (h : receipt o c s r = true) :
    o = true ∧ c = true ∧ s = true ∧ r = true := by
  simp [receipt, Bool.and_assoc] at h
  exact h
#print axioms draft_source
#print axioms disclosure_bound
#print axioms retry_bound
#print axioms receipt_bound
end DeckDraft
