/-
A Nous's own clock (2026-12-02). docs/superpowers/specs/2026-12-02-nous-own-clock-design.md

  brain/src/noesis_brain/own_clock.py     `next_due`
  brain/src/noesis_brain/rpc/handler.py   `use_own_clock`, `on_tick`, `_mind_can_step` + dispatch
  brain/src/noesis_brain/__main__.py      `BrainApp._start_own_clock`

Times are whole numbers here (the code uses floats and `floor`); behaviour over time is the
TLA+ spec verification/tla/OwnClock.tla; the property tests run the real code.
-/

namespace OwnClock

/-- `next_due`: the last tick and when it was delivered (none = no clock file), the wall time
now and the period (> 0). -/
def nextDue : Option (Nat × Nat) → Nat → Nat → Option Nat
  | none, _, _ => some 1
  | some (tick, stamp), now, period =>
      if now < stamp then none
      else if tick < tick + (now - stamp) / period then some (tick + (now - stamp) / period)
      else none

/-- P-OWNCLOCK-02: a delivered tick is always above the last one. -/
theorem own_clock_02_monotone (tick stamp now period d : Nat)
    (h : nextDue (some (tick, stamp)) now period = some d) : tick < d := by
  simp only [nextDue] at h
  by_cases h1 : now < stamp
  · simp [h1] at h
  · by_cases h2 : tick < tick + (now - stamp) / period
    · simp [h1, h2] at h; omega
    · simp [h1, h2] at h

/-- P-OWNCLOCK-02: the wall clock set back delivers nothing. -/
theorem own_clock_02_clock_back (tick stamp now period : Nat) (h : now < stamp) :
    nextDue (some (tick, stamp)) now period = none := by
  simp [nextDue, h]

/-- P-OWNCLOCK-03: after any gap, one look gives one tick, numbered by the periods that
passed — the ticks in between are skipped, not replayed. -/
theorem own_clock_03_numbered_by_wall_time (tick stamp now period d : Nat)
    (h : nextDue (some (tick, stamp)) now period = some d) : d = tick + (now - stamp) / period := by
  simp only [nextDue] at h
  by_cases h1 : now < stamp
  · simp [h1] at h
  · by_cases h2 : tick < tick + (now - stamp) / period
    · simp [h1, h2] at h; omega
    · simp [h1, h2] at h

/-- P-OWNCLOCK-03: once a tick is delivered at `now`, nothing more is due at `now`. -/
theorem own_clock_03_one_per_look (d now period : Nat) :
    nextDue (some (d, now)) now period = none := by
  simp [nextDue]

inductive Source | own | external
  deriving DecidableEq

/-- `_start_own_clock` + `use_own_clock`: chosen once at start; a Grid always wins. -/
def chooseSource (switchOn joined : Bool) : Source :=
  if switchOn && !joined then .own else .external

/-- `on_tick`: an outside tick reaches the mind only when the Brain keeps no clock of its own. -/
def outsideReachesMind (s : Source) : Bool := s == .external

/-- P-OWNCLOCK-01: on the own clock no outside tick reaches the mind; joined, the own clock
never runs. -/
theorem own_clock_01_one_clock (sw joined : Bool) :
    (chooseSource sw joined = .own → outsideReachesMind (chooseSource sw joined) = false) ∧
    (joined = true → chooseSource sw joined = .external) := by
  cases sw <;> cases joined <;> simp [chooseSource, outsideReachesMind]

/-- P-OWNCLOCK-05: posting needs a Grid wire client, and the own clock runs only without one. -/
theorem own_clock_05_silent (sw joined : Bool) (h : chooseSource sw joined = .own) :
    joined = false := by
  cases sw <;> cases joined <;> simp_all [chooseSource]

/-- The planner/decision dispatch: a step starts only when allowed and none is running. -/
def dispatch (inflight : Nat) (allowed : Bool) : Nat :=
  if allowed && inflight == 0 then inflight + 1 else inflight

/-- P-OWNCLOCK-04: at most one mind step in flight, whatever the order of ticks. -/
theorem own_clock_04_one_step (inflight : Nat) (allowed : Bool) (h : inflight ≤ 1) :
    dispatch inflight allowed ≤ 1 := by
  unfold dispatch
  split
  · rename_i hc
    simp at hc
    omega
  · exact h

/-- P-OWNCLOCK-04 over any sequence of ticks and step endings. -/
def run : Nat → List (Option Bool) → Nat
  | n, [] => n
  | n, some allowed :: rest => run (dispatch n allowed) rest   -- a tick
  | n, none :: rest => run (n - 1) rest                        -- a step ends

theorem own_clock_04_run (evs : List (Option Bool)) (n : Nat) (h : n ≤ 1) : run n evs ≤ 1 := by
  induction evs generalizing n with
  | nil => simpa [run] using h
  | cons e rest ih =>
    cases e with
    | none => exact ih _ (by omega)
    | some a => exact ih _ (own_clock_04_one_step n a h)

/-- P-OWNCLOCK-06: on the own clock, with a goal (allowed) and no step running, a tick starts one. -/
theorem own_clock_06_tick_starts_step : dispatch 0 true = 1 := rfl

end OwnClock
