namespace SubjectRecall

structure Event where
  owner : Bool
  eligible : Bool
  tokens : List String
  content : String

def candidates (query : List String) (rows : List Event) :=
  (rows.filter fun r => r.owner && r.eligible && query.all (r.tokens.contains ·)).map Event.content

def choose : List String → Option String
  | [] => none
  | x :: xs => if xs.all (· == x) then some x else none

-- P-GROUND-23
theorem matchedRow (query : List String) (rows : List Event) (s : String) :
    s ∈ candidates query rows ↔ ∃ r ∈ rows, r.owner ∧ r.eligible ∧
      (∀ t ∈ query, t ∈ r.tokens) ∧ r.content = s := by
  simp [candidates, and_assoc]

theorem literalIff (xs : List String) (s : String) :
    choose xs = some s ↔ s ∈ xs ∧ ∀ t ∈ xs, t = s := by
  cases xs with
  | nil => simp [choose]
  | cons a rest =>
    by_cases h : a = s
    · subst a
      simp [choose]
    · simp [choose, h]

theorem conflictUnknown (xs : List String) (a b : String) (ha : a ∈ xs) (hb : b ∈ xs)
    (diff : a ≠ b) : choose xs = none := by
  cases h : choose xs with
  | none => rfl
  | some s =>
    have all := ((literalIff xs s).mp h).2
    exact False.elim (diff ((all a ha).trans (all b hb).symm))

#print axioms matchedRow
#print axioms literalIff
#print axioms conflictUnknown
end SubjectRecall
