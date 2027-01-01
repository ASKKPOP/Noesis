namespace ChatRecovery

inductive Decision where
  | cancel | retry | notice | reply
  deriving DecidableEq

-- The caller has separated tool calls and stripped reasoning from the text.
def finish (cancelled blank : Bool) (calls retries : Nat) : Decision :=
  if cancelled then .cancel
  else if !blank then .reply
  else if calls = 0 ∧ retries = 0 then .retry
  else .notice

def budget (window : Option Nat) : Nat :=
  match window with
  | none => 2048
  | some n => min 8192 (n / 2)

-- P-CHATREL-01
theorem retryIff (cancelled blank : Bool) (calls retries : Nat) :
    finish cancelled blank calls retries = .retry ↔
      cancelled = false ∧ blank = true ∧ calls = 0 ∧ retries = 0 := by
  cases cancelled <;> cases blank <;> simp [finish]

theorem noReplay (calls retries : Nat) (seen : calls + retries > 0) :
    finish false true calls retries = .notice := by
  simp [finish]
  omega

theorem boundedBudget (n : Nat) :
    budget (some n) ≤ 8192 ∧ 2 * budget (some n) ≤ n ∧
    (budget (some n) = 8192 ∨ 2 * budget (some n) + 2 > n) := by
  simp only [budget]
  omega

#print axioms retryIff
#print axioms noReplay
#print axioms boundedBudget
end ChatRecovery
