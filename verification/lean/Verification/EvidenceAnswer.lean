namespace EvidenceAnswer

inductive Advice where
  | success | verify | changeStrategy | check
  deriving DecidableEq

structure Answer where
  total : Nat
  wins : Nat
  losses : Nat
  advice : Advice

-- A direct response has no model or tool step. None continues ordinary chat.
def respond (textOnly asksCount : Bool) (matchesFound wins losses : Nat) : Option Answer :=
  if textOnly && asksCount && matchesFound == 1 && wins + losses > 0 then
    let advice := if losses = 0 then Advice.success
                  else if wins > 0 then .verify
                  else if losses ≥ 2 then .changeStrategy
                  else .check
    some ⟨wins + losses, wins, losses, advice⟩
  else none

-- P-EVANS-01
theorem directIff (t q : Bool) (m w l : Nat) :
    (respond t q m w l).isSome ↔ t = true ∧ q = true ∧ m = 1 ∧ w + l > 0 := by
  simp [respond, and_assoc]

theorem exactCounts (t q : Bool) (m w l : Nat) (a : Answer) (h : respond t q m w l = some a) :
    a.total = w + l ∧ a.wins = w ∧ a.losses = l := by
  unfold respond at h
  split at h <;> simp at h
  subst a
  exact ⟨rfl,rfl,rfl⟩

theorem adviceMatches (w l : Nat) (a : Answer) (h : respond true true 1 w l = some a) :
    (a.advice = .verify ↔ w > 0 ∧ l > 0) ∧
    (a.advice = .changeStrategy ↔ w = 0 ∧ l ≥ 2) ∧
    (a.advice = .check ↔ w = 0 ∧ l = 1) ∧ (a.advice = .success ↔ l = 0) := by
  unfold respond at h
  split at h <;> simp at h
  subst a
  simp only
  by_cases zero : l = 0
  · simp [zero]
  by_cases mixed : w > 0
  · simp [zero, mixed, Nat.ne_of_gt mixed, Nat.pos_of_ne_zero zero]
  by_cases many : l ≥ 2 <;> simp [zero, mixed, many] <;> omega

#print axioms directIff
#print axioms exactCounts
#print axioms adviceMatches
end EvidenceAnswer
