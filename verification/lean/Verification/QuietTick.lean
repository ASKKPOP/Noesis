/-
A local Nous's own clock and quiet tick in the Rust Brain (port piece P4L step 1, D-MIND-10).
P-QUIETTICK-01, 02, 04, 05.

  brain-rs/src/clock.rs         `next_due`
  brain-rs/server/src/tick.rs   `Brain::tick` (the guard), `run_due_task`, reminders
  brain-rs/src/reminders.rs     `ReminderStore::fire_due`
  brain-rs/src/synopsis.rs      `synthesize` (at most 7 points)

Time is whole periods (the Rust code floors `(now - at) / period`); behaviour over time
(restarts, a clock set back, ticks arriving together) is verification/tla/QuietTick.tla.
-/

namespace QuietTick

/-! ### P-QUIETTICK-01 — the clock -/

structure Saved where
  tick : Int
  when : Int  -- `at` in clock.json

/-- `next_due` with whole periods: none until a full period has passed since the last tick. -/
def nextDue : Option Saved → Int → Option Int
  | none, _ => some 1
  | some s, now => if now < s.when then none else if s.tick + (now - s.when) > s.tick then some (s.tick + (now - s.when)) else none

/-- A delivered tick is always above the last one saved. -/
theorem due_above_last (s : Saved) (now d : Int) (h : nextDue (some s) now = some d) : d > s.tick := by
  simp only [nextDue] at h
  by_cases h1 : now < s.when
  · simp [h1] at h
  · by_cases h2 : s.tick + (now - s.when) > s.tick
    · simp [h1, h2] at h; omega
    · simp [h1, h2] at h

/-- A clock set back delivers nothing until it passes the last tick's time again. -/
theorem set_back_waits (s : Saved) (now : Int) (h : now < s.when) : nextDue (some s) now = none := by
  simp [nextDue, h]

/-- Ticks missed while asleep are skipped: one look jumps straight to the current tick. -/
theorem missed_ticks_skipped (s : Saved) (k : Int) (hk : 0 < k) : nextDue (some s) (s.when + k) = some (s.tick + k) := by
  have h1 : ¬ (s.when + k < s.when) := by omega
  have h2 : s.tick + (s.when + k - s.when) > s.tick := by omega
  simp only [nextDue, h1, h2, if_false, if_true]
  congr 1
  omega

/-- After a look saves (d, now), the same instant delivers nothing more. -/
theorem one_per_look (d now : Int) : nextDue (some ⟨d, now⟩) now = none := by
  simp [nextDue]

/-! ### P-QUIETTICK-02 — one tick at a time -/

/-- `Brain::tick`: when one is running the new one is skipped and nothing changes. -/
def tryTick (busy : Bool) (state : Nat) (body : Nat → Nat) : Bool × Nat :=
  if busy then (false, state) else (true, body state)

theorem busy_skips (state : Nat) (body : Nat → Nat) : tryTick true state body = (false, state) := rfl
theorem idle_runs (state : Nat) (body : Nat → Nat) : tryTick false state body = (true, body state) := rfl

/-! ### P-QUIETTICK-04 — which task runs, and reminders fire once -/

structure Task where
  id : Nat
  due : Int
  prio : Int
  deriving DecidableEq, Repr

/-- Run order: higher priority first, then earlier due tick, then lower id. -/
def before (a b : Task) : Prop := a.prio > b.prio ∨ (a.prio = b.prio ∧ (a.due < b.due ∨ (a.due = b.due ∧ a.id ≤ b.id)))

/-- The order is total, so the first due task is well defined. -/
theorem before_total (a b : Task) : before a b ∨ before b a := by
  unfold before; omega

/-- A task chosen from the due ones is due. -/
theorem chosen_is_due (tasks : List Task) (t : Int) (k : Task) (h : k ∈ tasks.filter (fun x => decide (x.due ≤ t))) :
    k.due ≤ t := by
  simpa using (List.mem_filter.mp h).2

structure Reminder where
  due : Int
  fired : Bool

def fire (t : Int) (r : Reminder) : Reminder × Bool :=
  if !r.fired && decide (t ≥ r.due) then ({ r with fired := true }, true) else (r, false)

/-- A reminder fires at most once, whatever ticks follow. -/
theorem fires_once (r : Reminder) (t u : Int) : (fire u (fire t r).1).2 = true → (fire t r).2 = false := by
  unfold fire
  by_cases h1 : r.fired <;> by_cases h2 : t ≥ r.due <;> by_cases h3 : u ≥ r.due <;> simp [h1, h2, h3]

/-- It fires at the first tick at or after its due tick. -/
theorem fires_when_due (r : Reminder) (t : Int) (h1 : r.fired = false) (h2 : t ≥ r.due) : (fire t r).2 = true := by
  simp [fire, h1, h2]

/-! ### P-QUIETTICK-05 — the synopsis -/

def maxPoints : Nat := 7

/-- The digest keeps the first seven ranked points. -/
def digest (ranked : List String) : List String := ranked.take maxPoints

theorem at_most_seven (ranked : List String) : (digest ranked).length ≤ 7 := by
  simp [digest, maxPoints]; omega

theorem digest_is_the_top (ranked : List String) : digest ranked <+: ranked := List.take_prefix _ _

/-- Synopses within one Brain's life are at least 120 ticks apart. -/
def synopsisDue (last t : Int) : Bool := decide (t - last ≥ 120)

theorem spaced (last t : Int) (h : synopsisDue last t = true) : t ≥ last + 120 := by
  simp [synopsisDue] at h; omega

#print axioms due_above_last
#print axioms set_back_waits
#print axioms missed_ticks_skipped
#print axioms one_per_look
#print axioms busy_skips
#print axioms idle_runs
#print axioms before_total
#print axioms chosen_is_due
#print axioms fires_once
#print axioms fires_when_due
#print axioms at_most_seven
#print axioms digest_is_the_top
#print axioms spaced

end QuietTick
