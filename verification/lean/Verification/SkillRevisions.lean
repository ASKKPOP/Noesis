namespace SkillRevisions

inductive Action where
  | revise (body : String)
  | restore (target : Nat)
  | outcome

def step (history : List String) (owned : Bool) (expected : Nat)
    (action : Action) : List String :=
  if owned && expected == history.length then
    match action with
    | .revise body => history ++ [body]
    | .restore target =>
      if 0 < target ∧ target < history.length then
        history ++ [history[target - 1]!]
      else history
    | .outcome => history
  else history

-- P-SKREV-01. Versions are one-based. A restoration copies the exact old body.
theorem rejectStale (h : List String) (owner : Bool) (v : Nat) (op : Action)
    (bad : owner = false ∨ v ≠ h.length) : step h owner v op = h := by
  rcases bad with ho | hv
  · simp [step, ho]
  · simp [step, hv]

theorem restoreVersion (h : List String) (t : Nat) (valid : 0 < t ∧ t < h.length) :
    let next := step h true h.length (.restore t)
    next.take h.length = h ∧ next.length = h.length + 1 ∧
    next[h.length]? = h[t-1]? := by
  have bound : t-1 < h.length := by omega
  simp [step, valid, bound, List.getElem?_append_right]

theorem keepHistory (h : List String) (owner : Bool) (v : Nat) (op : Action) :
    (step h owner v op).take h.length = h := by
  unfold step
  split
  · cases op with
    | restore t => dsimp only; split <;> simp
    | _ => simp
  · simp

theorem reportOutcome (h : List String) (owner : Bool) (v : Nat) :
    step h owner v .outcome = h := by simp [step]

theorem rejectInvalidRestore (h : List String) (t : Nat)
    (invalid : t = 0 ∨ h.length ≤ t) :
    step h true h.length (.restore t) = h := by
  have bad : ¬ (0 < t ∧ t < h.length) := by omega
  simp only [step, beq_self_eq_true, Bool.and_self, if_true, if_neg bad]

theorem reviseVersion (h : List String) (body : String) :
    (step h true h.length (.revise body))[h.length]? = some body := by
  simp [step, List.getElem?_append_right]

#print axioms rejectInvalidRestore
#print axioms reviseVersion
#print axioms rejectStale
#print axioms restoreVersion
#print axioms keepHistory
#print axioms reportOutcome
end SkillRevisions
