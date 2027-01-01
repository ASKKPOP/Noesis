namespace ChatRecovery

inductive Decision where
  | cancel | retry | notice | reply
  deriving DecidableEq

-- The caller has separated tool calls and stripped reasoning from the text.
def finish (cancelled blank requested saved : Bool) (calls retries : Nat) : Decision :=
  if cancelled then .cancel
  else if !blank && (!requested || saved) then .reply
  else if calls = 0 ∧ retries = 0 then .retry
  else .notice

def budget (window : Option Nat) : Nat :=
  match window with
  | none => 2048
  | some n => min 8192 (n / 2)

-- P-CHATREL-01
theorem retryIff (cancelled blank requested saved : Bool) (calls retries : Nat) :
    finish cancelled blank requested saved calls retries = .retry ↔
      cancelled = false ∧ (blank = true ∨ (requested = true ∧ saved = false)) ∧ calls = 0 ∧ retries = 0 := by
  cases cancelled <;> cases blank <;> cases requested <;> cases saved <;> simp [finish]

theorem noReplay (requested saved : Bool) (calls retries : Nat) (seen : calls + retries > 0) :
    finish false true requested saved calls retries = .notice := by
  simp [finish]
  omega

theorem noFalseConfirmation (blank : Bool) (calls retries : Nat) (spent : calls + retries > 0) :
    finish false blank true false calls retries = .notice := by
  simp [finish]
  omega

theorem confirmedWrite (cancelled blank saved : Bool) (calls retries : Nat)
    (ok : finish cancelled blank true saved calls retries = .reply) : saved = true := by
  cases cancelled <;> cases blank <;> cases saved <;> simp [finish] at *
  all_goals split at ok <;> contradiction

theorem boundedBudget (n : Nat) :
    budget (some n) ≤ 8192 ∧ 2 * budget (some n) ≤ n ∧
    (budget (some n) = 8192 ∨ 2 * budget (some n) + 2 > n) := by
  simp only [budget]
  omega

#print axioms retryIff
#print axioms noReplay
#print axioms noFalseConfirmation
#print axioms confirmedWrite
#print axioms boundedBudget
end ChatRecovery
