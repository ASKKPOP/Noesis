namespace GoalSpacePrivacy

structure Input where
  step : Nat
  isBuild : Bool
  ownerDesk : Bool
  persisted : Bool
  feedOpen : Bool
  detailBound : Bool
  interiorBound : Bool
  publicDesk : Bool
  current : Bool
  cardId : String
  publicReference : String
  libraryReference : String
  privateParcel : String
  privateInventory : String
  privateExchange : Bool
  draftId : String

def eligible (input : Input) : Bool :=
  input.isBuild && decide (1 ≤ input.step ∧ input.step ≤ 3) &&
  input.ownerDesk && input.persisted && input.feedOpen && input.detailBound &&
  input.interiorBound && input.publicDesk && input.current

structure Payload where
  workId : String
  references : List String
  fixedNote : String
  deriving DecidableEq

def note (step : Nat) : String :=
  "Observed a work desk in a publicly accessible Grid interior. Existing furniture is available for reuse." ++
  (if step = 3 then " Opened the published Library packet for the reading list." else "")

def refs (input : Input) : List String :=
  [input.publicReference] ++ (if input.step = 3 then [input.libraryReference] else [])

def project (input : Input) : Option Payload :=
  if eligible input then some ⟨input.cardId, refs input, note input.step⟩ else none

-- P-GOALSPACEPRIV-01
theorem public_projection (input : Input) (payload : Payload)
    (sent : project input = some payload) :
    payload.workId = input.cardId ∧ payload.references = refs input ∧
      payload.fixedNote = note input.step := by
  unfold project at sent
  split at sent
  · cases sent
    exact ⟨rfl, rfl, rfl⟩
  · contradiction

theorem private_independence (input : Input) (parcel inventory draft : String) (exchange : Bool) :
    project { input with privateParcel := parcel, privateInventory := inventory, privateExchange := exchange, draftId := draft } = project input := rfl

-- P-GOALSPACEPRIV-02
theorem unproved_held (input : Input) (missing : eligible input = false) :
    project input = none := by simp [project, missing]

theorem exchange_held (input : Input) (fourth : input.step = 4) : project input = none := by
  simp [project, eligible, fourth]

theorem test_held (input : Input) (isTest : input.isBuild = false) : project input = none := by
  simp [project, eligible, isTest]

#print axioms public_projection
#print axioms private_independence
#print axioms unproved_held
#print axioms exchange_held
#print axioms test_held
end GoalSpacePrivacy
