import Verification.AdaptiveBrainWeighting

namespace WritingLearning

-- P-WRITELEARN-01. One receipt identity per durable task, independent of its origin label.
def learn (trusted terminal seen : Bool) (weight : Nat) (success : Bool) : Bool × Nat :=
  if trusted && terminal && !seen then
    (true, AdaptiveBrainWeighting.toward weight (if success then 10000 else 0))
  else (seen, weight)

theorem replay (w : Nat) (success later : Bool) :
    let first := learn true true false w success
    learn true true first.1 first.2 later = first := by
  simp [learn]

theorem ignore (t done seen success : Bool) (w : Nat) (h : t = false ∨ done = false) :
    learn t done seen w success = (seen, w) := by
  rcases h with h | h <;> simp [learn, h]

theorem failure_decreases (w : Nat) (pos : 0 < w) :
    (learn true true false w false).2 < w := by
  simp [learn, AdaptiveBrainWeighting.toward, Nat.ne_of_gt pos]
  <;> omega

-- P-WRITELEARN-02. Drafts represent the ordered, already accepted portion of the plan.
structure Work where
  id : Nat
  attempts : Nat
  drafts : List String
  archived : Option Nat

def retry (owner valid : Bool) (w : Work) (fresh : Nat) : Option Work :=
  if owner && valid && w.attempts == 3 && w.archived.isNone && fresh != w.id then
    some ⟨fresh, 0, w.drafts, some w.id⟩
  else none

theorem owner_only (valid : Bool) (w : Work) (id : Nat) :
    retry false valid w id = none := by simp [retry]

theorem retry_once (w next : Work) (id other : Nat)
    (h : retry true true w id = some next) :
    next.id ≠ w.id ∧ next.attempts = 0 ∧ next.drafts = w.drafts ∧
    next.archived = some w.id ∧ retry true true {next with attempts := 3} other = none := by
  unfold retry at h
  split at h
  · rename_i guard
    simp at guard h
    subst next
    simp [retry, guard]
  · contradiction

end WritingLearning
#print axioms WritingLearning.replay
#print axioms WritingLearning.ignore
#print axioms WritingLearning.failure_decreases
#print axioms WritingLearning.owner_only
#print axioms WritingLearning.retry_once
