namespace ChatDiscussion

structure Card where
  question : String
  choices : List String
  deriving DecidableEq

/-- Validation abstracts over the JSON and field checks exercised by the Swift properties. -/
def display (valid : Bool) (card : Card) : Option Card :=
  if valid then some card else none

-- P-CHATDISCUSS-01
theorem displaysOnlyValidCards (valid : Bool) (card shown : Card) :
    display valid card = some shown ↔ valid = true ∧ shown = card := by
  cases valid <;> simp [display, eq_comm]

def select (source : Nat) (latest : Option Nat) (waiting : Bool)
    (offered : List String) (choice : String) : Option String :=
  if latest = some source ∧ waiting = false ∧ choice ∈ offered then some choice else none

-- P-CHATDISCUSS-02
theorem selectionRequiresCurrentOffer (source : Nat) (latest : Option Nat) (waiting : Bool)
    (offered : List String) (choice accepted : String) :
    select source latest waiting offered choice = some accepted ↔
      (latest = some source ∧ waiting = false ∧ choice ∈ offered) ∧ accepted = choice := by
  by_cases allowed : latest = some source ∧ waiting = false ∧ choice ∈ offered
  · simp [select, allowed, eq_comm]
  · simp [select, allowed]

inductive Style where
  | heading | list | paragraph | code
  deriving DecidableEq

def render (fenced : Bool) (style : Style) (safeLink : Bool) : Style × Bool :=
  if fenced then (.code, false) else (style, safeLink)

-- P-CHATDISCUSS-03
theorem fencedLinesAreLiteral (style : Style) (safeLink : Bool) :
    render true style safeLink = (.code, false) := rfl

-- P-CHATDISCUSS-03
theorem proseKeepsStyleAndSafeLinks (style : Style) (safeLink : Bool) :
    render false style safeLink = (style, safeLink) := rfl

def keepHistory (limit : Nat) (prose context : List Nat) : List Nat :=
  prose.take (limit - context.length) ++ context

-- P-CHATDISCUSS-04: context represents the exact question and choices as Unicode scalars.
theorem historyKeepsContextWithinLimit (limit : Nat) (prose context : List Nat)
    (fits : context.length ≤ limit) :
    ∃ kept, keepHistory limit prose context = kept ++ context ∧
      (keepHistory limit prose context).length ≤ limit := by
  refine ⟨prose.take (limit - context.length), rfl, ?_⟩
  simp only [keepHistory, List.length_append, List.length_take]
  have prefixFits := Nat.min_le_left (limit - context.length) prose.length
  omega

#print axioms displaysOnlyValidCards
#print axioms selectionRequiresCurrentOffer
#print axioms fencedLinesAreLiteral
#print axioms proseKeepsStyleAndSafeLinks
#print axioms historyKeepsContextWithinLimit

end ChatDiscussion
