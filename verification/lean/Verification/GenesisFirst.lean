namespace GenesisFirst

-- One key per (identity, stage), per milestone, or per wiki title.
def insertOnce (old : Option Nat) (candidate : Nat) (allowed : Bool) : Option Nat :=
  if allowed && old.isNone then some candidate else old

-- P-FIRSTSPACE-01
def dispatch (permission current valid claimed : Bool) : Bool :=
  permission && current && valid && !claimed

theorem dispatch_once (p c v old : Bool) :
    dispatch p c v old = true ↔ p = true ∧ c = true ∧ v = true ∧ old = false := by
  simp [dispatch, and_assoc]

-- P-FIRSTFRIEND-01
theorem first_friend (old : Option Nat) (event : Nat)
    (linked authorized live contact acknowledged : Bool) :
    insertOnce old event (linked && authorized && live && contact && acknowledged) ≠ old ↔
      old = none ∧ linked = true ∧ authorized = true ∧ live = true ∧
      contact = true ∧ acknowledged = true := by
  cases old <;> simp [insertOnce, and_assoc]

-- P-FIRSTRESOURCE-01
def startJob (current genesis ready free terminal : Bool) (last now : Nat) : Bool :=
  current && genesis && ready && free && !terminal && decide (last + 5 ≤ now)

theorem resource_due (c g r f t : Bool) (last now : Nat) :
    startJob c g r f t last now = true ↔
      c = true ∧ g = true ∧ r = true ∧ f = true ∧ t = false ∧ last + 5 ≤ now := by
  simp [startJob, and_assoc]

-- P-FIRSTDESK-01
theorem private_index (old : Option Nat) (page refs : Nat) (current : Bool) :
    insertOnce old page (current && decide (0 < refs)) ≠ old ↔
      old = none ∧ current = true ∧ 0 < refs := by
  cases old <;> simp [insertOnce, Nat.pos_iff_ne_zero]

-- P-DRAFTOPEN-01. The caller compares only recent drafts of this goal.
def repeats (text previous : List Char) : Bool :=
  decide (100 ≤ text.length) && decide (text.take 100 = previous.take 100)

theorem reject_same_opening (opening tail₁ tail₂ : List Char) (size : opening.length = 100) :
    repeats (opening ++ tail₁) (opening ++ tail₂) = true := by
  unfold repeats
  have take (t : List Char) : (opening ++ t).take 100 = opening := by
    rw [← size, List.take_left]
  simp [take, size]

-- P-REFSHARE-01. A pending offer binds one friend and one greeting.
def exchange (sender peer greeting prior ageMs : Nat) (live friends ack : Bool) : Bool :=
  live && friends && ack && decide (ageMs < 300000) && decide (sender ≠ peer) && decide (greeting = prior)

theorem bilateral (s p g prior ageMs : Nat) (live friends ack : Bool) :
    exchange s p g prior ageMs live friends ack = true ↔
      live = true ∧ friends = true ∧ ack = true ∧ ageMs < 300000 ∧ s ≠ p ∧ g = prior := by
  simp [exchange, and_assoc]

def saveReceipt (exchanged : Bool) (entry expected greeting visit : Nat) : Bool :=
  exchanged && decide (entry = expected) && decide (greeting = visit)

theorem matching_receipt (exchanged : Bool) (e expected g visit : Nat) :
    saveReceipt exchanged e expected g visit = true ↔
      exchanged = true ∧ e = expected ∧ g = visit := by
  simp [saveReceipt, and_assoc]

#print axioms matching_receipt
#print axioms dispatch_once
#print axioms first_friend
#print axioms resource_due
#print axioms private_index
#print axioms reject_same_opening
#print axioms bilateral
end GenesisFirst
