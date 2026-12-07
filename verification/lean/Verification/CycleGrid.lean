/-
P-CYCLEGRID-01..04: a mind step that may use the Grid (D-MIND-16). 01 and 02 are the Python Brain,
03 and 04 the Rust Brain: the same statements.
Models brain/src/noesis_brain/prompts/decision.py `build_decision_prompt` (the options) and
rpc/handler.py `_run_decision_cycle` / `_use_grid`; brain-rs/src/prompts.rs `build_decision_prompt`,
brain-rs/server/src/tool_loop.rs `use_grid` and `CycleTools::specs`.
-/
namespace CycleGrid

/-- The options of the decision prompt: those it had, with `use_grid` before `rest` when usable. -/
def options (usable : Bool) (before : List String) : List String :=
  before ++ (if usable then ["use_grid"] else []) ++ ["rest"]

/-- P-CYCLEGRID-01: not usable, the options are what they were. -/
theorem unusable_unchanged (before) : options false before = before ++ ["rest"] := by
  simp [options]

/-- P-CYCLEGRID-01, P-CYCLEGRID-03: offered exactly when usable. -/
theorem offered_iff (usable before) (h : "use_grid" ∉ before) : "use_grid" ∈ options usable before ↔ usable = true := by
  cases usable <;> simp [options, h]

/-- The calls a step makes: none unless offered and chosen, else at most six turns' worth. -/
def calls (offered chose : Bool) (asked : List (List String)) : List String :=
  if offered && chose then (asked.take 6).flatten else []

/-- What is mirrored: each call's name and the digest of its output, nothing else. -/
def mirror (digest : String → String) (ran : List String) : List (String × String) :=
  ran.map fun n => (n, digest n)

/-- P-CYCLEGRID-02, P-CYCLEGRID-04: an answer nobody offered runs nothing. -/
theorem unoffered_runs_nothing (chose asked) : calls false chose asked = [] := by
  simp [calls]

/-- P-CYCLEGRID-02: at most six model turns are acted on. -/
theorem at_most_six_turns (o c asked) : calls o c asked = calls o c (asked.take 6) := by
  simp [calls, List.take_take]

/-- P-CYCLEGRID-02: the mirror names every call that ran, in order. -/
theorem mirror_names_what_ran (digest ran) : (mirror digest ran).map Prod.fst = ran := by
  simp [mirror, List.map_map, Function.comp_def]

/-- The research cycle's tools: the built-in ones, then the Grid's whose name no built-in has. -/
def research (builtin grid : List String) : List String :=
  builtin ++ grid.filter (fun g => !builtin.contains g)

/-- P-CYCLEGRID-03: with no Grid tool the list is the built-in one. -/
theorem research_unchanged (builtin) : research builtin [] = builtin := by
  simp [research]

/-- P-CYCLEGRID-03: the built-in tools come first, in their order. -/
theorem builtin_first (builtin grid) : (research builtin grid).take builtin.length = builtin := by
  simp [research]

/-- P-CYCLEGRID-03: whatever is offered is a built-in tool, or a Grid tool no built-in tool shares a
name with. -/
theorem offered_from_builtin_or_unshadowed_grid (builtin grid g) (h : g ∈ research builtin grid) :
    g ∈ builtin ∨ (g ∈ grid ∧ g ∉ builtin) := by
  unfold research at h
  rcases List.mem_append.mp h with h | h
  · exact Or.inl h
  · have hp := List.mem_filter.mp h
    exact Or.inr ⟨hp.1, by simpa using hp.2⟩

/-- P-CYCLEGRID-03: a Grid tool a built-in tool shares a name with is not offered a second time. -/
theorem shadowed_once (builtin grid g) (hb : g ∈ builtin) :
    ((research builtin grid).filter (· == g)).length = (builtin.filter (· == g)).length := by
  have none : (grid.filter (fun x => !builtin.contains x)).filter (· == g) = [] := by
    rw [List.filter_eq_nil_iff]
    intro a ha hag
    have hpair := List.mem_filter.mp ha
    have same : a = g := by simpa using hag
    subst same
    simpa [hb] using hpair.2
  unfold research
  rw [List.filter_append, none]
  simp

#print axioms unusable_unchanged
#print axioms offered_iff
#print axioms unoffered_runs_nothing
#print axioms at_most_six_turns
#print axioms mirror_names_what_ran
#print axioms research_unchanged
#print axioms builtin_first
#print axioms offered_from_builtin_or_unshadowed_grid
#print axioms shadowed_once

end CycleGrid
