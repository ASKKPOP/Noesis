namespace AdaptiveLessons

structure Evidence where
  current : Bool
  relevant : Bool
  successes : Nat
  failures : Nat

inductive Advice where
  | verify
  | changeStrategy
  | check
  deriving DecidableEq

def eligible (e : Evidence) : Bool := e.current && e.relevant && e.failures > 0

def strategy (e : Evidence) : Advice :=
  if e.successes > 0 ∧ e.failures > 0 then .verify
  else if e.failures ≥ 2 then .changeStrategy
  else .check

-- Bounded selection in priority order. The eligibility bound holds in any order.
def guidance (fresh : Bool) (ranked : List Evidence) :=
  if fresh then (ranked.filter eligible).take 3 else []

-- P-ADPLAN-01
theorem staleSilent (ranked : List Evidence) : guidance false ranked = [] := by
  rfl

theorem boundedCurrent (ranked : List Evidence) :
    (guidance true ranked).length ≤ 3 ∧
    ∀ e ∈ guidance true ranked, e ∈ ranked ∧ e.current = true ∧ e.relevant = true ∧ e.failures > 0 := by
  constructor
  · simp [guidance, Nat.min_le_left]
  · intro e h
    obtain ⟨member, ok⟩ := List.mem_filter.mp (List.mem_of_mem_take h)
    simp [eligible] at ok
    exact ⟨member, ok.1.1, ok.1.2, ok.2⟩

theorem mixedFirst (e : Evidence) (pos : e.successes > 0) (neg : e.failures > 0) :
    strategy e = .verify := by
  simp [strategy, pos, neg]

theorem repeatedFailure (e : Evidence) (neg : e.failures ≥ 2) (noneWon : e.successes = 0) :
    strategy e = .changeStrategy := by
  simp [strategy, neg, noneWon]

#print axioms staleSilent
#print axioms boundedCurrent
#print axioms mixedFirst
#print axioms repeatedFailure
end AdaptiveLessons
