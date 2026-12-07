/-
A Rust Brain joining a Grid (port piece P3a, 2026-12-04). P-GRIDJOIN-01, P-GRIDJOIN-02.

  brain-rs/server/src/grid.rs   `GridLink.read_clock`
  brain-rs/src/enroll.rs        `models_for_provider`

A clock answer is a valid tick (`some t`) or not (`none`: an error, an unreadable body, a negative
or non-integer tick). The property tests run the real Rust code against a scripted Grid, and the
model choice against Python's (brain/parity/fixtures/grid_models.json); these are statements about
this model. The loop over time is verification/tla/GridClock.tla.
-/

namespace GridJoin

/-- `read_clock`: a valid tick replaces the Brain's; anything else leaves it. -/
def read (tick : Int) : Option Nat → Int
  | some t => t
  | none => tick

/-- The Brain's tick after a run of answers, from -1. -/
def follow (answers : List (Option Nat)) : Int := answers.foldl read (-1)

/-- P-GRIDJOIN-01: the tick is the last valid tick the Grid reported, or -1 when there was none. -/
theorem tick_is_last_valid (answers : List (Option Nat)) :
    follow answers = ((answers.filterMap id).getLast?.map (fun t => (t : Int))).getD (-1) := by
  unfold follow
  suffices h : ∀ (start : Int) (xs : List (Option Nat)),
      xs.foldl read start = ((xs.filterMap id).getLast?.map (fun t => (t : Int))).getD start by
    exact h (-1) answers
  intro start xs
  induction xs generalizing start with
  | nil => simp
  | cons a as ih =>
    cases a with
    | none => simp [List.foldl, read, ih]
    | some t =>
      simp only [List.foldl, read, ih, List.filterMap_cons, id]
      cases h : (as.filterMap id).getLast? with
      | none => simp [h, List.getLast?_cons]
      | some u => simp [h, List.getLast?_cons]

/-- P-GRIDJOIN-01: a failed read never changes the tick. -/
theorem failure_keeps (tick : Int) : read tick none = tick := rfl

/-- `models_for_provider`, the choice for one tier: a Claude Brain takes only a `claude-` model the
owner chose, else "not chosen"; an Ollama Brain takes the Grid's local model. -/
def pick (claude : Bool) (ownerChoice : Option String) (gridLocal : String) : String :=
  if claude then
    match ownerChoice with
    | some m => if m.startsWith "claude-" then m else "qwen3:4b"
    | none => "qwen3:4b"
  else gridLocal

/-- P-GRIDJOIN-02: a Claude Brain never runs the Grid's local model (unless it happens to be the
owner's own `claude-` choice). -/
theorem claude_ignores_grid_local (owner : Option String) (g : String)
    (hg : ¬ g.startsWith "claude-") (hq : g ≠ "qwen3:4b") : pick true owner g ≠ g := by
  intro h
  unfold pick at h
  cases owner with
  | none => exact hq h.symm
  | some m =>
    by_cases hm : m.startsWith "claude-" = true
    · simp only [hm, if_true] at h
      subst h
      exact hg hm
    · simp only [hm] at h
      exact hq h.symm

/-- P-GRIDJOIN-02: an Ollama Brain runs the Grid's local model. -/
theorem ollama_takes_grid_local (owner : Option String) (g : String) : pick false owner g = g := rfl

end GridJoin
