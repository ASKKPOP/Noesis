/-
Why run_code is on or off, said at start (2026-12-06). P-TOOLNOTE-01, P-TOOLNOTE-02.

  brain/src/noesis_brain/sandbox/executor.py      `describe_docker_check`
  brain/src/noesis_brain/connectors/tools_server.py `start_note`
  brain-rs/src/mcp.rs                              `stderr_note`

P-TOOLNOTE-01 is modelled by what decides the answer (the text of the reason is the property tests');
P-TOOLNOTE-02 by a line as a list of characters, "control character" as a given test, and the trim
left out (it only removes characters). Pure: no behaviour over time (TLA+ N/A, V-9.2).
-/

namespace ToolNote

/-- How the Docker check went: where the CLI was found, how `docker info` ended. -/
inductive Ended where
  | exited (code : Int)
  | timedOut
  | failed
  deriving DecidableEq, Repr

/-- Docker counts only when the CLI was found and `docker info` exited 0 — what the check answered before. -/
def available (found : Bool) (ended : Ended) : Bool :=
  found && ended == .exited 0

/-- P-TOOLNOTE-01: adding the reason does not change the answer. -/
theorem available_iff (found : Bool) (ended : Ended) :
    available found ended = true ↔ found = true ∧ ended = .exited 0 := by
  unfold available
  cases found <;> simp

/-- The Brain's rule for one stderr line of a connector. -/
def note (builtin server : String) (pre : List Char) (ctrl : Char → Bool) (max : Nat)
    (line : List Char) : Option (List Char) :=
  if server = builtin ∧ pre.isPrefixOf line = true then
    let kept := ((line.drop pre.length).filter (fun c => !ctrl c)).take max
    if kept = [] then none else some kept
  else none

/-- P-TOOLNOTE-02: another connector's stderr is never logged … -/
theorem other_server_dropped (b s : String) (pre : List Char) (ctrl : Char → Bool) (m : Nat)
    (line : List Char) (h : s ≠ b) : note b s pre ctrl m line = none := by
  simp [note, h]

/-- … nor a line of the built-in one without the prefix … -/
theorem no_prefix_dropped (b s : String) (pre : List Char) (ctrl : Char → Bool) (m : Nat)
    (line : List Char) (h : pre.isPrefixOf line = false) : note b s pre ctrl m line = none := by
  simp [note, h]

/-- … and what is logged has no control character … -/
theorem logged_has_no_control (b s : String) (pre : List Char) (ctrl : Char → Bool) (m : Nat)
    (line r : List Char) (h : note b s pre ctrl m line = some r) : ∀ c ∈ r, ctrl c = false := by
  unfold note at h
  split at h
  · dsimp only at h
    split at h
    · contradiction
    · injection h with h
      intro c hc
      rw [← h] at hc
      have := (List.mem_filter.mp (List.mem_of_mem_take hc)).2
      simpa using this
  · contradiction

/-- … and is at most `m` characters. -/
theorem logged_is_bounded (b s : String) (pre : List Char) (ctrl : Char → Bool) (m : Nat)
    (line r : List Char) (h : note b s pre ctrl m line = some r) : r.length ≤ m := by
  unfold note at h
  split at h
  · dsimp only at h
    split at h
    · contradiction
    · injection h with h
      rw [← h]
      exact List.length_take_le _ _
  · contradiction

#print axioms available_iff
#print axioms other_server_dropped
#print axioms no_prefix_dropped
#print axioms logged_has_no_control
#print axioms logged_is_bounded

end ToolNote
