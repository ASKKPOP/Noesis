/-
The Nous app's Dashboard (2026-12-02). P-DASH-01..03.

  apps/nous-mac/Sources/NousMac/DashboardData.swift  `Dashboard.group`, `Dashboard.subtasks`, `Dashboard.health`

The property tests run the real Swift code on generated inputs, against the Brain's own GoalLedger (Python) and
board rules (Rust); these are statements about this model.
-/

namespace Dashboard

inductive Status | pending | done | failed
  deriving DecidableEq

structure Task where
  id : Nat
  status : Status

def isPending (t : Task) : Bool := t.status = .pending

def count (s : Status) (ts : List Task) : Nat := (ts.filter (fun t => t.status = s)).length

/-- P-DASH-01: a goal's done, failed and to-do counts add up to its tasks. -/
theorem dash_01_counts (ts : List Task) :
    count .done ts + count .failed ts + count .pending ts = ts.length := by
  induction ts with
  | nil => rfl
  | cons t ts ih =>
    cases h : t.status <;> simp [count, List.filter_cons, h] at ih ⊢ <;> omega

/-- `next`: in a goal's tasks (oldest first), the first one still to do (GoalLedger.next_task). -/
def next (ts : List Task) : Option Task := ts.find? isPending

/-- P-DASH-01: "next" is a task of the goal that is still to do … -/
theorem dash_01_next_pending (ts : List Task) (t : Task) (h : next ts = some t) :
    t ∈ ts ∧ t.status = .pending := by
  unfold next at h
  exact ⟨List.mem_of_find?_eq_some h, by simpa [isPending] using List.find?_some h⟩

/-- … and, with the tasks oldest first, no task still to do is older. -/
theorem dash_01_next_oldest (ts : List Task) (hs : ts.Pairwise (fun a b => a.id ≤ b.id)) (t : Task)
    (h : next ts = some t) : ∀ u ∈ ts, u.status = .pending → t.id ≤ u.id := by
  induction ts with
  | nil => simp [next] at h
  | cons a ts ih =>
    intro u hu pu
    rw [List.pairwise_cons] at hs
    unfold next at h
    by_cases pa : isPending a = true
    · simp [List.find?_cons, pa] at h
      subst h
      rcases List.mem_cons.mp hu with rfl | hu
      · exact Nat.le_refl _
      · exact hs.1 u hu
    · simp [List.find?_cons, pa] at h
      rcases List.mem_cons.mp hu with rfl | hu
      · simp [isPending, pu] at pa
      · exact ih hs.2 h u hu pu

/-- A board subtask's state; helpers by number. -/
inductive Sub | open_ | taken (h : Nat) | finished (h : Nat) | landed (h : Nat) (passed : Bool)
  deriving DecidableEq

inductive Line | take (h : Nat) | finish (h : Nat) | land (h : Nat) (passed : Bool)

/-- One board line for this subtask: applied only when the board's rules allow it, ignored otherwise. -/
def step : Sub → Line → Sub
  | .open_, .take h => .taken h
  | .taken o, .finish h => if o = h then .finished o else .taken o
  | .finished o, .land h p => if o = h then .landed o p else .finished o
  | s, _ => s

def owner : Sub → Option Nat
  | .open_ => none
  | .taken o | .finished o | .landed o _ => some o

/-- P-DASH-02: once a helper owns a subtask, no line changes who owns it (the first to take it, forever). -/
theorem dash_02_owner_kept (s : Sub) (l : Line) (o : Nat) (h : owner s = some o) : owner (step s l) = some o := by
  cases s <;> cases l <;> simp only [step] <;> (try split) <;> simp_all [owner]

def rank : Sub → Nat
  | .open_ => 0 | .taken _ => 1 | .finished _ => 2 | .landed _ _ => 3

/-- P-DASH-02: a subtask only moves forward (open → taken → finished → landed), one step at most per line. -/
theorem dash_02_forward (s : Sub) (l : Line) : rank s ≤ rank (step s l) ∧ rank (step s l) ≤ rank s + 1 := by
  cases s <;> cases l <;> simp only [step] <;> (try split) <;> simp [rank]

/-- P-DASH-02: a landed subtask never changes. -/
theorem dash_02_landed_final (o : Nat) (p : Bool) (l : Line) : step (.landed o p) l = .landed o p := by
  cases l <;> rfl

/-- Its own clock: ticking while the last tick is at most three periods old. -/
def ticking (age period : Nat) : Bool := age ≤ 3 * period

/-- P-DASH-03: once late, it stays late as time goes on (until a new tick). -/
theorem dash_03_late_stays (a b p : Nat) (late : ticking a p = false) (hab : a ≤ b) : ticking b p = false := by
  simp [ticking] at *; omega

/-- P-DASH-03: a tick three periods old still counts as ticking. -/
theorem dash_03_edge (p : Nat) : ticking (3 * p) p = true := by simp [ticking]

end Dashboard
