namespace LiteralRecall

structure Event where
  own : Bool
  draft : Bool
  isMatch : Bool
  excerpt : String

def eligible (e : Event) := e.own && !e.draft && e.isMatch
def lookup (history : List Event) := (history.find? eligible).map Event.excerpt

-- P-RECALL-22
theorem newestLiteral (history : List Event) (e : Event)
    (own : e.own = true) (fact : e.draft = false) (hit : e.isMatch = true) :
    lookup (e :: history) = some e.excerpt := by
  simp [lookup, List.find?, eligible, own, fact, hit]

theorem skipExcluded (history : List Event) (e : Event)
    (exclude : e.own = false ∨ e.draft = true ∨ e.isMatch = false) :
    lookup (e :: history) = lookup history := by
  rcases exclude with h | h | h <;> simp [lookup, List.find?, eligible, h]

theorem unknownIff (history : List Event) :
    lookup history = none ↔ ∀ e ∈ history, e.own = false ∨ e.draft = true ∨ e.isMatch = false := by
  induction history with
  | nil => simp [lookup]
  | cons e es ih =>
    rcases e with ⟨o,d,m,t⟩
    cases o <;> cases d <;> cases m <;>
      simp [lookup, List.find?, eligible] at ih ⊢ <;> exact ih

#print axioms newestLiteral
#print axioms skipExcluded
#print axioms unknownIff
end LiteralRecall
