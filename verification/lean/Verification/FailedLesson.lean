/-
What a failed task leaves behind in a Nous's mind. P-LOCALMIND-06, P-LOCALMIND-07.

  brain-rs/server/src/mind.rs    `finish_decision` (work_task), `task_done`, `task_attempted`,
                                 `reflection_due`, the reflection's reset in `start_mind`
  brain-rs/server/src/store.rs   `mark_attempt` (LEDGER_MAX_ATTEMPTS = 3)
  brain/src/noesis_brain/rpc/handler.py  `record_task_outcome`, `_should_run_reflection_cycle`

One task and the mind's count, as pure functions. Several tasks, the reflection running while
decisions go on, and its end are verification/tla/FailedLesson.tla.
-/

namespace FailedLesson

inductive Status where
  | pending | done | failed
  deriving DecidableEq

structure Task where
  status : Status
  attempts : Nat

def maxAttempts : Nat := 3
def reflectAfter : Nat := 3

structure Mind where
  task : Task
  /-- memories `Lesson: failed '<task>' — <note>` naming this task -/
  lessons : Nat
  /-- `failed_since_reflection` -/
  failed : Nat

/-- What the model decided about the task: finished (`completed` exactly true), worked on but not
finished, or anything else (rest, speak, move, an unreadable answer). -/
inductive Decision where
  | finished | unfinished | other

/-- `finish_decision`: only a pending task is worked (`next_task`); `task_done`, or
`task_attempted`: one more attempt, and the one that fails the task keeps a lesson and counts. -/
def step (m : Mind) : Decision → Mind
  | .finished => if m.task.status = .pending then { m with task := { m.task with status := .done } } else m
  | .unfinished =>
    if m.task.status = .pending then
      if m.task.attempts + 1 ≥ maxAttempts then
        { task := ⟨.failed, m.task.attempts + 1⟩, lessons := m.lessons + 1, failed := m.failed + 1 }
      else { m with task := ⟨.pending, m.task.attempts + 1⟩ }
    else m
  | .other => m

def run (m : Mind) (ds : List Decision) : Mind := ds.foldl step m

/-- A task as the planner adds it, with the mind's count as it stands. -/
def fresh (failed : Nat) : Mind := ⟨⟨.pending, 0⟩, 0, failed⟩

/-- What holds for a task from the moment it is added. -/
def inv (f : Nat) (m : Mind) : Prop :=
  m.task.attempts ≤ maxAttempts ∧
  (m.task.status = .failed ↔ m.task.attempts = maxAttempts) ∧
  m.lessons = (if m.task.status = .failed then 1 else 0) ∧
  m.failed = f + m.lessons

theorem inv_fresh (f : Nat) : inv f (fresh f) := by
  simp [inv, fresh, maxAttempts]

theorem inv_step (f : Nat) (m : Mind) (d : Decision) (h : inv f m) : inv f (step m d) := by
  obtain ⟨h1, h2, h3, h4⟩ := h
  cases d with
  | other => exact ⟨h1, h2, h3, h4⟩
  | finished =>
    unfold step
    by_cases hp : m.task.status = .pending
    · simp only [hp, if_true]
      refine ⟨h1, ?_, ?_, ?_⟩
      · constructor
        · intro e; cases e
        · intro e; rw [← h2] at e; rw [hp] at e; cases e
      · simp [hp] at h3; simpa using h3
      · simp [hp] at h3; simp [h3] at h4; simpa [h3] using h4
    · simp only [hp, if_false]; exact ⟨h1, h2, h3, h4⟩
  | unfinished =>
    unfold step
    by_cases hp : m.task.status = .pending
    · have hne : m.task.attempts ≠ maxAttempts := fun e => by rw [← h2] at e; rw [hp] at e; cases e
      have hl : m.lessons = 0 := by simp [hp] at h3; exact h3
      simp only [hp, if_true]
      by_cases ha : m.task.attempts + 1 ≥ maxAttempts
      · simp only [ha, if_true]
        refine ⟨?_, ?_, ?_, ?_⟩
        · simp only [maxAttempts] at *; omega
        · simp only [maxAttempts] at *; simp; omega
        · simp [hl]
        · simp [hl] at h4 ⊢; omega
      · simp only [ha, if_false]
        refine ⟨?_, ?_, ?_, ?_⟩
        · simp only [maxAttempts] at *; omega
        · constructor
          · intro e; cases e
          · intro e; simp only [maxAttempts] at *; omega
        · simp [hl]
        · exact h4
    · simp only [hp, if_false]; exact ⟨h1, h2, h3, h4⟩

theorem inv_run (f : Nat) (ds : List Decision) : ∀ m, inv f m → inv f (run m ds) := by
  induction ds with
  | nil => intro m h; exact h
  | cons d ds ih => intro m h; exact ih (step m d) (inv_step f m d h)

/-- P-LOCALMIND-06: whatever the decisions, a task leaves exactly one lesson if it failed and
none otherwise. -/
theorem one_lesson_iff_failed (f : Nat) (ds : List Decision) :
    (run (fresh f) ds).lessons = (if (run (fresh f) ds).task.status = .failed then 1 else 0) :=
  (inv_run f ds (fresh f) (inv_fresh f)).2.2.1

/-- P-LOCALMIND-06: a task fails at its third unfinished attempt, not before. -/
theorem fails_at_the_third (f : Nat) :
    (run (fresh f) [.unfinished, .unfinished]).task.status = .pending ∧
    (run (fresh f) [.unfinished, .unfinished, .unfinished]).task.status = .failed := by
  simp [run, step, fresh, maxAttempts]

/-- P-LOCALMIND-07: one decision raises the count by one when it fails the task, by nothing
otherwise. -/
theorem count_step (m : Mind) (d : Decision) :
    (step m d).failed =
      m.failed + (if m.task.status ≠ .failed ∧ (step m d).task.status = .failed then 1 else 0) := by
  cases d with
  | other => simp [step]
  | finished =>
    unfold step
    by_cases hp : m.task.status = .pending <;> simp [hp]
  | unfinished =>
    unfold step
    by_cases hp : m.task.status = .pending
    · by_cases ha : m.task.attempts + 1 ≥ maxAttempts <;> simp [hp, ha]
    · simp [hp]

/-- P-LOCALMIND-07: across any decisions, the count rose by exactly the lessons kept. -/
theorem count_is_lessons (f : Nat) (ds : List Decision) :
    (run (fresh f) ds).failed = f + (run (fresh f) ds).lessons :=
  (inv_run f ds (fresh f) (inv_fresh f)).2.2.2

/-- `reflection_due`: none running, and 3 failures or the interval reached. -/
def reflectionDue (m : Mind) (inflight interval : Bool) : Bool :=
  !inflight && (decide (m.failed ≥ reflectAfter) || interval)

/-- P-LOCALMIND-07: at 3 failures a reflection is due unless one is already running. -/
theorem due_at_three (m : Mind) (interval : Bool) (h : m.failed ≥ reflectAfter) :
    reflectionDue m false interval = true := by
  simp [reflectionDue]; exact Or.inl h

/-- Below 3 failures they alone never make a reflection due. -/
theorem not_due_below_three (m : Mind) (h : m.failed < reflectAfter) :
    reflectionDue m false false = false := by
  simp [reflectionDue, reflectAfter] at h ⊢; omega

/-- The reflection's end, whatever its outcome (`start_mind`, `_run_reflection_cycle`). -/
def reflectionEnds (m : Mind) : Mind := { m with failed := 0 }

/-- P-LOCALMIND-07: when the reflection ends the count is 0, and the lessons stay. -/
theorem ends_at_zero (m : Mind) :
    (reflectionEnds m).failed = 0 ∧ (reflectionEnds m).lessons = m.lessons := by
  simp [reflectionEnds]

#print axioms one_lesson_iff_failed
#print axioms fails_at_the_third
#print axioms count_step
#print axioms count_is_lessons
#print axioms due_at_three
#print axioms not_due_below_three
#print axioms ends_at_zero

end FailedLesson
