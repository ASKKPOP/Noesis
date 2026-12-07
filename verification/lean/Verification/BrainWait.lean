/-
P-APPWAIT-01: why a running Brain is not answering yet.
Models apps/nous-mac `BrainWait.reason` and `BrainWait.explain`. A log line is who wrote it (`brain`),
whether it says the Brain is waiting (`waiting`), and its words (`text`).
-/
namespace BrainWait

structure Line where
  brain : Bool
  waiting : Bool
  text : Nat

/-- The newest line the Brain wrote, if any. -/
def newest : List Line → Option Line
  | [] => none
  | l :: rest => match newest rest with
    | some n => some n
    | none => if l.brain then some l else none

/-- What the Brain waits for: its newest line, when that line says it is waiting. -/
def reason (logs : List Line) : Option Line :=
  match newest logs with
  | some l => if l.waiting then some l else none
  | none => none

/-- What the app shows for a failed request. -/
def explain (notAnswering running : Bool) (logs : List Line) (usual : Nat) : Nat :=
  if notAnswering && running then
    match reason logs with
    | some l => l.text
    | none => usual
  else usual

theorem newest_is_brain (logs : List Line) (l : Line) (h : newest logs = some l) :
    l.brain = true ∧ l ∈ logs := by
  induction logs with
  | nil => simp [newest] at h
  | cons x rest ih =>
    unfold newest at h
    cases hr : newest rest with
    | some n =>
      rw [hr] at h
      simp only [Option.some.injEq] at h
      subst h
      exact ⟨(ih hr).1, List.mem_cons_of_mem _ (ih hr).2⟩
    | none =>
      rw [hr] at h
      by_cases hb : x.brain = true
      · simp only [hb, if_true, Option.some.injEq] at h
        subst h
        exact ⟨hb, List.mem_cons_self _ _⟩
      · simp [hb] at h

/-- P-APPWAIT-01: the reason is a line of the log, written by the Brain, that says it is waiting. -/
theorem reason_is_a_waiting_brain_line (logs : List Line) (l : Line) (h : reason logs = some l) :
    l.brain = true ∧ l.waiting = true ∧ l ∈ logs := by
  unfold reason at h
  cases hn : newest logs with
  | none => rw [hn] at h; simp at h
  | some n =>
    rw [hn] at h
    by_cases hw : n.waiting = true
    · simp only [hw, if_true, Option.some.injEq] at h
      subst h
      exact ⟨(newest_is_brain logs n hn).1, hw, (newest_is_brain logs n hn).2⟩
    · simp [hw] at h

theorem newest_append (logs : List Line) (l : Line) :
    newest (logs ++ [l]) = if l.brain then some l else newest logs := by
  induction logs with
  | nil => simp [newest]
  | cons x rest ih =>
    simp only [List.cons_append, newest]
    rw [show rest.append [l] = rest ++ [l] from rfl, ih]
    by_cases hb : l.brain = true
    · simp [hb]
    · simp [hb]

/-- P-APPWAIT-01: only the Brain's newest line counts. A later Brain line replaces the reason (and
    clears it when it does not say the Brain waits); a line from anyone else changes nothing. -/
theorem reason_append (logs : List Line) (l : Line) :
    reason (logs ++ [l]) =
      if l.brain then (if l.waiting then some l else none) else reason logs := by
  unfold reason
  rw [newest_append]
  by_cases hb : l.brain = true
  · simp [hb]
  · simp [hb]

/-- P-APPWAIT-01: the usual message is shown unless nothing answered, the Brain runs and it gives a reason. -/
theorem explain_usual (notAnswering running : Bool) (logs : List Line) (usual : Nat)
    (h : notAnswering = false ∨ running = false ∨ reason logs = none) :
    explain notAnswering running logs usual = usual := by
  unfold explain
  rcases h with h | h | h
  · simp [h]
  · simp [h]
  · simp [h]

/-- P-APPWAIT-01: otherwise the Brain's own reason is shown. -/
theorem explain_reason (logs : List Line) (usual : Nat) (l : Line) (h : reason logs = some l) :
    explain true true logs usual = l.text := by
  simp [explain, h]

end BrainWait
