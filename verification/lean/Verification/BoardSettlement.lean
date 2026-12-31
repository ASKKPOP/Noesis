/-
An owner settles claimed board work of their own Nous (settleClaimedTask, owner-board-settlement.ts).
One step: the request as the database commits it.
-/
namespace BoardSettlement

inductive Status where
  | posted | claimed | settled
  deriving DecidableEq, Repr

structure State where
  owner : Nat
  status : Status
  pay : Nat
  host : Nat
  worker : Nat
  owed : Nat
  deriving DecidableEq, Repr

/-- `cap`: the most one host may owe one worker (the ledger's rule, older than this path). -/
def settle (cap : Nat) (person : Nat) (s : State) : State :=
  if person = s.owner then
    if s.status = .claimed then
      if s.pay ≤ s.host then
        { s with status := .settled, host := s.host - s.pay, worker := s.worker + s.pay }
      else if s.owed + s.pay ≤ cap then { s with status := .settled, owed := s.owed + s.pay }
      else s
    else s
  else s

-- P-BOARDSETTLE-01
theorem stranger_changes_nothing (cap p : Nat) (s : State) (h : p ≠ s.owner) : settle cap p s = s := by
  simp [settle, h]

-- P-BOARDSETTLE-02: no money appears or vanishes.
theorem money_conserved (cap p : Nat) (s : State) :
    (settle cap p s).host + (settle cap p s).worker = s.host + s.worker := by
  unfold settle
  split <;> try rfl
  split <;> try rfl
  split
  · simp; omega
  · split <;> rfl

-- P-BOARDSETTLE-02: the owner's confirmation pays or records exactly the pay, or changes nothing at the cap.
theorem pays_in_full (cap : Nat) (s : State) (h : s.status = .claimed) :
    (settle cap s.owner s).worker + (settle cap s.owner s).owed = s.worker + s.owed + s.pay
      ∨ (settle cap s.owner s = s ∧ s.host < s.pay ∧ cap < s.owed + s.pay) := by
  simp only [settle, h, if_true]
  split
  · left; simp; omega
  · split
    · left; simp; omega
    · right; exact ⟨rfl, by omega, by omega⟩

-- P-BOARDSETTLE-02: any further confirmation, by anyone, changes nothing.
theorem settles_once (cap p q : Nat) (s : State) (h : (settle cap p s).status = .settled) :
    settle cap q (settle cap p s) = settle cap p s := by
  generalize settle cap p s = r at h ⊢
  simp [settle, h]

-- P-BOARDSETTLE-03
theorem only_claimed (cap p : Nat) (s : State) (h : s.status ≠ .claimed) : settle cap p s = s := by
  simp [settle, h]

#print axioms stranger_changes_nothing
#print axioms money_conserved
#print axioms pays_in_full
#print axioms settles_once
#print axioms only_claimed
end BoardSettlement
