/-
P-CYCLEGRID-01..02: a mind step that may use the Grid (D-MIND-16).
Models brain/src/noesis_brain/prompts/decision.py `build_decision_prompt` (the options) and
rpc/handler.py `_run_decision_cycle` / `_use_grid`.
-/
namespace CycleGrid

/-- The options of the decision prompt: those it had, with `use_grid` before `rest` when usable. -/
def options (usable : Bool) (before : List String) : List String :=
  before ++ (if usable then ["use_grid"] else []) ++ ["rest"]

/-- P-CYCLEGRID-01: not usable, the options are what they were. -/
theorem unusable_unchanged (before) : options false before = before ++ ["rest"] := by
  simp [options]

/-- P-CYCLEGRID-01: offered exactly when usable. -/
theorem offered_iff (usable before) (h : "use_grid" ∉ before) : "use_grid" ∈ options usable before ↔ usable = true := by
  cases usable <;> simp [options, h]

/-- The calls a step makes: none unless offered and chosen, else at most six turns' worth. -/
def calls (offered chose : Bool) (asked : List (List String)) : List String :=
  if offered && chose then (asked.take 6).flatten else []

/-- What is mirrored: each call's name and the digest of its output, nothing else. -/
def mirror (digest : String → String) (ran : List String) : List (String × String) :=
  ran.map fun n => (n, digest n)

/-- P-CYCLEGRID-02: an answer nobody offered runs nothing. -/
theorem unoffered_runs_nothing (chose asked) : calls false chose asked = [] := by
  simp [calls]

/-- P-CYCLEGRID-02: at most six model turns are acted on. -/
theorem at_most_six_turns (o c asked) : calls o c asked = calls o c (asked.take 6) := by
  simp [calls, List.take_take]

/-- P-CYCLEGRID-02: the mirror names every call that ran, in order. -/
theorem mirror_names_what_ran (digest ran) : (mirror digest ran).map Prod.fst = ran := by
  simp [mirror, List.map_map, Function.comp_def]

#print axioms unusable_unchanged
#print axioms offered_iff
#print axioms unoffered_runs_nothing
#print axioms at_most_six_turns
#print axioms mirror_names_what_ran

end CycleGrid
