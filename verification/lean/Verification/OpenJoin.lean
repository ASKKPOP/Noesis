namespace OpenJoin
inductive Charter where
  | free | approval | fee (amount : Nat) | dissolved
  deriving DecidableEq

inductive Outcome where
  | joined | pending | charged (amount : Nat) | blocked
  deriving DecidableEq

def join : Charter → Outcome
  | .free => .joined
  | .approval => .pending
  | .fee n => .charged n
  | .dissolved => .blocked

def joinOpen (locked : Charter) : Outcome :=
  if locked = .free then join locked else .blocked

-- P-PULSE-03
theorem lockedOnly (c : Charter) :
    (joinOpen c = .joined ↔ c = .free) ∧
    joinOpen c ≠ .pending ∧ ∀ n, joinOpen c ≠ .charged n := by
  cases c <;> simp [joinOpen, join]

#print axioms lockedOnly
end OpenJoin
