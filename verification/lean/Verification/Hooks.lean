/-
A Nous's hooks (2026-12-02). docs/superpowers/specs/2026-12-02-nous-hooks-design.md

  brain/src/noesis_brain/hooks/engine.py   `HookEngine.on_tick` (the schedule), `pre_tool` / `_decide`
  brain/src/noesis_brain/hooks/config.py   `_group` (matcher "", "*" → none), `matches`, `parse_hooks`

Behaviour over time (slow runs, gaps, stop) is the TLA+ spec verification/tla/HookSchedule.tla; the
property tests run the real engine with real subprocesses.
-/

namespace Hooks

/-- `on_tick`'s rule: a Tick hook is due on its first tick, then once `every` ticks have passed. -/
def due (last : Option Nat) (t every : Nat) : Bool :=
  match last with
  | none => true
  | some l => l + every ≤ t

/-- `on_tick`: it starts when due and free; `last` moves only when it starts. -/
def step (last : Option Nat) (busy : Bool) (t every : Nat) : Option Nat × Bool :=
  if due last t every && !busy then (some t, true) else (last, false)

/-- P-HOOKS-02: never twice on one tick (every ≥ 1). -/
theorem hooks_02_not_twice_on_a_tick (t every : Nat) (h : 1 ≤ every) : due (some t) t every = false := by
  simp [due]; omega

/-- P-HOOKS-02: after a run at `l`, nothing before `l + every`. -/
theorem hooks_02_spacing (l t every : Nat) (h : t < l + every) : due (some l) t every = false := by
  simp [due]; omega

/-- P-HOOKS-02: due and free always starts; and a start records the tick. -/
theorem hooks_02_runs_when_due_and_free (last : Option Nat) (t every : Nat) (h : due last t every = true) :
    step last false t every = (some t, true) := by
  simp [step, h]

/-- P-HOOKS-03: a busy hook never starts, and its schedule is left as it was. -/
theorem hooks_03_busy_never_starts (last : Option Nat) (t every : Nat) :
    step last true t every = (last, false) := by
  simp [step]

/-- What a PreToolUse hook came back with. -/
inductive Outcome
  | exit (code : Nat) (stderr : String)
  | timeout
  | launchFailed
  | promptReply (okFalse : Bool) (reason : String)

/-- `_decide`: the reason the tool is blocked, or none. -/
def decide : Outcome → Option String
  | .exit code err => if code = 2 then some (if err.isEmpty then "blocked by a PreToolUse hook" else err) else none
  | .timeout => none
  | .launchFailed => none
  | .promptReply okFalse r =>
      if okFalse then some (if r.isEmpty then "blocked by a PreToolUse hook" else r) else none

/-- P-HOOKS-04: a tool is blocked exactly on exit 2 or a prompt reply with "ok": false. -/
theorem hooks_04_blocks_exactly (o : Outcome) :
    (decide o).isSome = (match o with
      | .exit code _ => code == 2
      | .promptReply okFalse _ => okFalse
      | _ => false) := by
  cases o with
  | exit code err => by_cases h : code = 2 <;> simp [decide, h]
  | timeout => rfl
  | launchFailed => rfl
  | promptReply okFalse r => cases okFalse <;> simp [decide]

/-- `_group`'s matcher: absent, "" and "*" all mean "everything" (none). -/
def normalize : Option String → Option String
  | none => none
  | some m => if m = "" ∨ m = "*" then none else some m

/-- P-HOOKS-06: the three ways of saying "everything" are the same. -/
theorem hooks_06_match_all (m : Option String) (h : m = none ∨ m = some "" ∨ m = some "*") :
    normalize m = none := by
  rcases h with h | h | h <;> subst h <;> simp [normalize]

/-- P-HOOKS-06: any other matcher is kept as written. -/
theorem hooks_06_kept (m : String) (h1 : m ≠ "") (h2 : m ≠ "*") : normalize (some m) = some m := by
  simp [normalize, h1, h2]

/-- P-HOOKS-01: no valid file, no hooks — the engine is given nothing to run. -/
def hooksToRun (valid : Bool) (declared : List α) : List α := if valid then declared else []

theorem hooks_01_off_without_file (declared : List α) : hooksToRun false declared = [] := rfl

/-- `_run_one` for a command hook: what becomes a memory — only exit 0's output, cut to 4,000 characters. -/
def kept (code : Nat) (out : String) : Option String :=
  if code = 0 ∧ out ≠ "" then some (String.mk (out.toList.take 4000)) else none

/-- P-HOOKS-05: a failing command leaves nothing behind in memory. -/
theorem hooks_05_failure_keeps_nothing (code : Nat) (out : String) (h : code ≠ 0) : kept code out = none := by
  simp [kept, h]

/-- P-HOOKS-05: whatever a command prints, at most 4,000 characters are kept. -/
theorem hooks_05_output_bounded (code : Nat) (out s : String) (h : kept code out = some s) : s.length ≤ 4000 := by
  unfold kept at h
  split at h
  · cases h
    simp [String.length, List.length_take]; omega
  · cases h

/-- A background hook's task when `drain` looks: still running, finished with the callback that takes it
out of the engine's set still queued, or already out. -/
inductive Task | run | done | gone
  deriving DecidableEq

/-- `drain`'s loop test: the tasks it still waits on — only those running. -/
def waitsOn (ts : List Task) : List Task := ts.filter (· = .run)

/-- P-HOOKS-07: `drain` returns only when no hook is still running. -/
theorem hooks_07_returns_only_when_drained (ts : List Task) (h : waitsOn ts = []) :
    ∀ t ∈ ts, t ≠ .run := by
  intro t ht hr
  subst hr
  have : Task.run ∈ waitsOn ts := by simp [waitsOn, List.mem_filter, ht]
  simp [h] at this

/-- P-HOOKS-07: finished tasks never hold `drain` up, their callbacks queued or not — once nothing runs,
there is nothing left to wait on (the drain before the fix waited on every task still in the set). -/
theorem hooks_07_finished_tasks_do_not_hold (ts : List Task) (h : ∀ t ∈ ts, t ≠ .run) :
    waitsOn ts = [] := by
  simp only [waitsOn, List.filter_eq_nil_iff, decide_eq_true_eq]
  exact h

end Hooks
