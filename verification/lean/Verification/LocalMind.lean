/-
A local Nous's mind on its own clock in the Rust Brain (port piece P4L step 2, D-MIND-10).
P-LOCALMIND-01, P-LOCALMIND-02, P-LOCALMIND-03, P-LOCALMIND-04.

  brain-rs/server/src/mind.rs    `planner_due`, `decision_due`, `reflection_due`, `start_mind`,
                                 `decide` (speak), `task_done`
  brain-rs/server/src/tick.rs    where the tick asks for the dues
  brain-rs/server/src/store.rs   `mark_attempt` (LEDGER_MAX_ATTEMPTS = 3)

One tick's decision about the mind, as pure functions. Behaviour over time (steps still running
when later ticks arrive, the model going down and coming back) is verification/tla/LocalMind.tla.
-/

namespace LocalMind

/-! ### P-LOCALMIND-01, P-LOCALMIND-02 — what a tick starts -/

structure Mind where
  lastPlan : Int
  lastDec : Int
  /-- ticks counted since the last reflection, before this tick's -/
  counter : Int
  failed : Int
  stepInflight : Bool
  reflInflight : Bool

structure Due where
  plan : Bool
  decide : Bool
  reflect : Bool

/-- The planner when the top goal's ledger is dry and 200 ticks have passed since the last plan;
otherwise the decision every 20 ticks; the reflection after 20 counted ticks or 3 failures. -/
def dues (m : Mind) (t : Int) (hasGoal : Bool) (pending : Nat) : Due :=
  let plan := !m.stepInflight && decide (t - m.lastPlan ≥ 200) && hasGoal && pending == 0
  { plan := plan
    decide := !plan && !m.stepInflight && decide (t - m.lastDec ≥ 20) && hasGoal
    reflect := !m.reflInflight && (decide (m.counter + 1 ≥ 20) || decide (m.failed ≥ 3)) }

def anyDue (d : Due) : Bool := d.plan || d.decide || d.reflect

/-- The rest gate: one probe when a step is due, none otherwise. -/
def probes (d : Due) : Nat := if anyDue d then 1 else 0

theorem at_most_one_probe (d : Due) : probes d ≤ 1 := by
  unfold probes; split <;> omega

theorem probe_only_when_due (d : Due) (h : probes d = 1) : anyDue d = true := by
  unfold probes at h; split at h
  · assumption
  · omega

theorem idle_tick_no_probe (d : Due) (h : anyDue d = false) : probes d = 0 := by
  simp [probes, h]

theorem never_both (m : Mind) (t : Int) (g : Bool) (p : Nat) :
    ¬ ((dues m t g p).plan = true ∧ (dues m t g p).decide = true) := by
  simp only [dues]
  cases m.stepInflight <;> cases g <;> simp <;> intro h1 h2 _ <;> omega

theorem plan_only_when_dry (m : Mind) (t : Int) (g : Bool) (p : Nat)
    (h : (dues m t g p).plan = true) : p = 0 := by
  simp [dues] at h; omega

theorem plan_spaced (m : Mind) (t : Int) (g : Bool) (p : Nat)
    (h : (dues m t g p).plan = true) : t ≥ m.lastPlan + 200 := by
  simp [dues] at h; omega

theorem decision_spaced (m : Mind) (t : Int) (g : Bool) (p : Nat)
    (h : (dues m t g p).decide = true) : t ≥ m.lastDec + 20 := by
  simp [dues] at h; omega

/-- A step still running blocks the planner and the decision. -/
theorem inflight_blocks (m : Mind) (t : Int) (g : Bool) (p : Nat) (h : m.stepInflight = true) :
    (dues m t g p).plan = false ∧ (dues m t g p).decide = false := by
  simp [dues, h]

/-- A reflection still running blocks another. -/
theorem reflection_inflight_blocks (m : Mind) (t : Int) (g : Bool) (p : Nat) (h : m.reflInflight = true) :
    (dues m t g p).reflect = false := by
  simp [dues, h]

/-! ### P-LOCALMIND-03 — the goal ledger -/

inductive Status where
  | pending | done | failed
  deriving DecidableEq

structure Task where
  status : Status
  attempts : Nat

def maxAttempts : Nat := 3

/-- `mark_attempt`: one more attempt; the task fails at the third. -/
def markAttempt (k : Task) : Task :=
  { status := if k.attempts + 1 ≥ maxAttempts then .failed else .pending, attempts := k.attempts + 1 }

/-- What a task the mind has handled looks like. -/
def wellFormed (k : Task) : Prop :=
  k.attempts ≤ maxAttempts ∧ (k.status = .failed ↔ k.attempts = maxAttempts)

/-- The mind only tries pending tasks (`next_task`), and trying keeps a task well formed. -/
theorem attempt_keeps_well_formed (k : Task) (hw : wellFormed k) (hp : k.status = .pending) :
    wellFormed (markAttempt k) := by
  obtain ⟨h1, h2⟩ := hw
  have : k.attempts ≠ maxAttempts := fun e => by rw [← h2] at e; rw [hp] at e; cases e
  simp only [wellFormed, markAttempt, maxAttempts] at *
  constructor
  · omega
  · by_cases h : k.attempts + 1 ≥ 3 <;> simp [h] <;> omega

theorem fails_at_the_third (k : Task) : (markAttempt k).status = .failed ↔ k.attempts + 1 ≥ 3 := by
  simp only [markAttempt, maxAttempts]
  by_cases h : k.attempts + 1 ≥ 3 <;> simp [h]

/-- A done task is never tried again: `next_task` gives only pending ones. -/
def nextTask (ks : List Task) : Option Task := ks.find? (fun k => k.status == .pending)

theorem next_is_pending (ks : List Task) (k : Task) (h : nextTask ks = some k) : k.status = .pending := by
  have := List.find?_some h
  simpa using this

/-- `total = total_count or 1`: a completed task advances its goal by 1/total, never by 1/0. -/
def total (n : Nat) : Nat := if n = 0 then 1 else n

theorem total_pos (n : Nat) : total n ≥ 1 := by
  unfold total; split <;> omega

/-! ### P-LOCALMIND-04 — off the Grid, a decision to speak stays private -/

def prefix_ : List Char := "Wanted to say: \"".toList

/-- `'Wanted to say: "' + text.strip()[:500] + '"'` -/
def spoken (stripped : List Char) : List Char := prefix_ ++ stripped.take 500 ++ ['"']

theorem spoken_bounded (s : List Char) : (spoken s).length ≤ 517 := by
  simp [spoken, prefix_, List.length_take]
  omega

theorem spoken_keeps_short (s : List Char) (h : s.length ≤ 500) : spoken s = prefix_ ++ s ++ ['"'] := by
  simp [spoken, List.take_of_length_le h]

#print axioms at_most_one_probe
#print axioms probe_only_when_due
#print axioms idle_tick_no_probe
#print axioms never_both
#print axioms plan_only_when_dry
#print axioms plan_spaced
#print axioms decision_spaced
#print axioms inflight_blocks
#print axioms reflection_inflight_blocks
#print axioms attempt_keeps_well_formed
#print axioms fails_at_the_third
#print axioms next_is_pending
#print axioms total_pos
#print axioms spoken_bounded
#print axioms spoken_keeps_short

end LocalMind
