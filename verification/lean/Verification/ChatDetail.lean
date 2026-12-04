/-
What Chat shows of a tool call, and the step list (D-MIND-16, 2026-12-04). P-CHATCTL-09.

  apps/nous-mac/Sources/NousMac/ChatActions.swift  `ChatActions.withDetail`, `PlanStep.shown`

The reply's actions and the stream's tool steps are the same calls in the same order. The input
and result the stream showed are attached to an action only when the two lists name the same
tools in the same order; otherwise the actions are left as they are. The step list is shown only
for three or more steps. Statements about this model; apps/nous-mac/Tests/NousMacTests/
ChatActionsTests.swift runs the real functions on generated inputs.
-/

namespace ChatDetail

/-- `withDetail`: the actions' tool names, and the tool names of the stream's tool steps. The
detail is attached when the lists are equal; otherwise nothing is. The result keeps the actions'
own tools either way. -/
def attach (actions steps : List String) : Bool := actions == steps

/-- P-CHATCTL-09: detail goes to an action only when the stream showed the same calls in the
same order. -/
theorem attach_iff_same_calls (actions steps : List String) :
    attach actions steps = true ↔ actions = steps := by
  simp [attach]

/-- P-CHATCTL-09: with a different count, no detail is attached. -/
theorem different_count_no_detail (actions steps : List String)
    (h : actions.length ≠ steps.length) : attach actions steps = false := by
  simp only [attach, beq_eq_false_iff_ne, ne_eq]
  intro e
  exact h (by rw [e])

/-- P-CHATCTL-09: in a different order (same count, different names) no detail is attached. -/
theorem different_names_no_detail (actions steps : List String) (h : actions ≠ steps) :
    attach actions steps = false := by
  simp only [attach, beq_eq_false_iff_ne, ne_eq]
  exact h

/-- The step list is shown for three or more steps. -/
def shownLen (n : Nat) : Nat := if 3 ≤ n then n else 0

/-- P-CHATCTL-09: a job of fewer than three steps shows no list; three or more shows all of it. -/
theorem list_from_three (n : Nat) : (n < 3 → shownLen n = 0) ∧ (3 ≤ n → shownLen n = n) := by
  constructor
  · intro h; simp [shownLen]; omega
  · intro h; simp [shownLen, h]

end ChatDetail
