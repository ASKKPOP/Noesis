namespace GoalGapPrivacy

-- The source kind and receipt, DOI syntax, quote membership and card ID are checked by Rust.
structure Input where
  publicSource : Bool
  matchingReceipt : Bool
  safeDoi : Bool
  exactQuote : Bool
  supported : Bool
  safeCardId : Bool
  current : Bool
  cardId : String
  sourceUrl : String
  sourceQuote : String
  draftId : String
  draftReason : String

def eligible (input : Input) : Bool :=
  input.publicSource && input.matchingReceipt && input.safeDoi && input.exactQuote &&
  input.supported && input.safeCardId && input.current

structure Payload where
  workId : String
  evidence : String
  deriving DecidableEq

def project (input : Input) : Option Payload :=
  if eligible input then
    some ⟨input.cardId, input.sourceUrl ++ "\nExact public excerpt: " ++ input.sourceQuote⟩
  else none

-- P-GOALGAPPRIV-01
theorem source_projection (input : Input) (payload : Payload)
    (sent : project input = some payload) :
    payload.workId = input.cardId ∧
    payload.evidence = input.sourceUrl ++ "\nExact public excerpt: " ++ input.sourceQuote := by
  unfold project at sent
  split at sent
  · cases sent
    exact ⟨rfl, rfl⟩
  · contradiction

theorem private_draft_independence (input : Input) (newId newReason : String) :
    project { input with draftId := newId, draftReason := newReason } = project input := rfl

-- P-GOALGAPPRIV-02
theorem unbound_refused (input : Input) (unbound : eligible input = false) :
    project input = none := by
  simp [project, unbound]

#print axioms source_projection
#print axioms private_draft_independence
#print axioms unbound_refused
end GoalGapPrivacy
