namespace GoalBallotCommit

structure Informed where
  own : Bool
  eligible : Bool
  openPhase : Bool
  exactBody : Bool
  current : Bool
  localModel : Bool
  durable : Bool
  nonceValid : Bool
  deriving DecidableEq

def send (b : Informed) : Bool :=
  b.own && b.eligible && b.openPhase && b.exactBody && b.current && b.localModel && b.durable && b.nonceValid

-- P-GOALVOTECOM-01/02
theorem eligible_and_durable (b : Informed) (h : send b = true) :
    b.own = true ∧ b.eligible = true ∧ b.openPhase = true ∧ b.exactBody = true ∧
    b.current = true ∧ b.localModel = true ∧ b.durable = true ∧ b.nonceValid = true := by
  simpa [send, and_assoc] using h

def reserve (stored candidate : Option Nat) (diskExact : Bool) : Option Nat :=
  if diskExact then stored.or candidate else stored

-- P-GOALVOTECOM-02: no repeat reservation replaces an existing choice/nonce identity.
theorem reserve_no_replace (stored : Nat) (candidate : Option Nat) (diskExact : Bool) :
    reserve (some stored) candidate diskExact = some stored := by
  cases diskExact <;> rfl

def ack (version owner civic subject digest commitment accepted : Bool) : Bool :=
  version && owner && civic && subject && digest && commitment && accepted

theorem exact_receipt (version owner civic subject digest commitment accepted : Bool)
    (h : ack version owner civic subject digest commitment accepted = true) :
    version = true ∧ owner = true ∧ civic = true ∧ subject = true ∧ digest = true ∧ commitment = true ∧ accepted = true := by
  simpa [ack, and_assoc] using h

end GoalBallotCommit
