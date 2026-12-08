/-
The app's work runs for its whole life, whatever its window does (2026-12-07). P-BGRUN-02.

  apps/nous-mac/Sources/NousMac/AppLife.swift  `AppLife.next`

The property tests run the real Swift on generated event sequences (AppLifeTests).
-/

namespace AppLife

inductive Event | launched | windowOpened | windowClosed | terminating
  deriving DecidableEq

inductive Step | startWork | quit
  deriving DecidableEq

structure State where
  working : Bool := false
  ended : Bool := false

def next (s : State) : Event → State × List Step
  | .launched => if !s.working && !s.ended then ({ s with working := true }, [.startWork]) else (s, [])
  | .terminating => if !s.ended then ({ s with ended := true }, [.quit]) else (s, [])
  | _ => (s, [])

/-- Feed events in order; the final state and every step, in order. -/
def run (s : State) : List Event → State × List Step
  | [] => (s, [])
  | e :: es => let r := next s e; let t := run r.1 es; (t.1, r.2 ++ t.2)

def isWindow : Event → Bool
  | .windowOpened | .windowClosed => true
  | _ => false

/-- P-BGRUN-02: a window opening or closing never does anything. -/
theorem window_does_nothing (s : State) (e : Event) (h : isWindow e = true) : next s e = (s, []) := by
  cases e <;> simp [isWindow] at h <;> rfl

/-- P-BGRUN-02: the same sequence without its window events does exactly the same. -/
theorem window_free (s : State) (es : List Event) : run s es = run s (es.filter (fun e => !isWindow e)) := by
  induction es generalizing s with
  | nil => rfl
  | cons e es ih =>
    cases e with
    | launched => rw [List.filter_cons_of_pos (by rfl)]; simp only [run]; rw [ih]
    | terminating => rw [List.filter_cons_of_pos (by rfl)]; simp only [run]; rw [ih]
    | windowOpened =>
      rw [List.filter_cons_of_neg (by decide)]
      show ((run s es).1, [] ++ (run s es).2) = _
      rw [List.nil_append, ih]
    | windowClosed =>
      rw [List.filter_cons_of_neg (by decide)]
      show ((run s es).1, [] ++ (run s es).2) = _
      rw [List.nil_append, ih]

/-- P-BGRUN-02: an app that opens with no window starts its work at once. -/
theorem opens_with_no_window : (run {} [.launched]).2 = [.startWork] := rfl

/-- Once quit, the app does nothing more. -/
theorem ended_stays (s : State) (es : List Event) (h : s.ended = true) : run s es = (s, []) := by
  induction es with
  | nil => rfl
  | cons e es ih =>
    have hn : next s e = (s, []) := by cases e <;> simp [next, h]
    simp only [run, hn, ih, List.nil_append]

/-- Once started (and not quit), starting again does nothing. -/
theorem working_no_start (s : State) (es : List Event) (h : s.working = true) :
    (run s es).2.count .startWork = 0 := by
  induction es generalizing s with
  | nil => rfl
  | cons e es ih =>
    simp only [run, List.count_append]
    cases e with
    | launched => simp [next, h, ih s h]
    | windowOpened => simp [next, ih s h]
    | windowClosed => simp [next, ih s h]
    | terminating =>
      cases he : s.ended
      · simp [next, he, ih { s with ended := true } h]
      · simp [next, he, ih s h]

/-- P-BGRUN-02: the work starts at most once. -/
theorem starts_at_most_once (s : State) (es : List Event) : (run s es).2.count .startWork ≤ 1 := by
  induction es generalizing s with
  | nil => simp [run]
  | cons e es ih =>
    simp only [run, List.count_append]
    cases e with
    | launched =>
      cases hw : s.working <;> cases he : s.ended
      · simp [next, hw, he]; rw [working_no_start _ es rfl]; decide
      all_goals (simp [next, hw, he]; exact ih s)
    | windowOpened => simp [next]; exact ih s
    | windowClosed => simp [next]; exact ih s
    | terminating =>
      cases he : s.ended
      · simp [next, he, ended_stays { s with ended := true } es rfl]
      · simp [next, he]; exact ih s

/-- P-BGRUN-02: quitting runs at most once. -/
theorem quits_at_most_once (s : State) (es : List Event) : (run s es).2.count .quit ≤ 1 := by
  induction es generalizing s with
  | nil => simp [run]
  | cons e es ih =>
    simp only [run, List.count_append]
    cases e with
    | launched =>
      cases hw : s.working <;> cases he : s.ended
      all_goals (simp [next, hw, he]; first | exact ih _ | exact ih s)
    | windowOpened => simp [next]; exact ih s
    | windowClosed => simp [next]; exact ih s
    | terminating =>
      cases he : s.ended
      · simp [next, he, ended_stays { s with ended := true } es rfl]
      · simp [next, he]; exact ih s

/-- P-BGRUN-02: an app that launches before it quits starts its work, whatever its window did first. -/
theorem launch_starts (ws es : List Event) (h : ∀ e ∈ ws, isWindow e = true) :
    Step.startWork ∈ (run {} (ws ++ .launched :: es)).2 := by
  have hf : (ws ++ Event.launched :: es).filter (fun e => !isWindow e)
      = Event.launched :: es.filter (fun e => !isWindow e) := by
    rw [List.filter_append, List.filter_eq_nil_iff.mpr (by intro e he; simp [h e he])]
    rfl
  rw [window_free, hf]
  simp [run, next]

end AppLife
