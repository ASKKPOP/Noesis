/-
The chat's step list (`plan_set`, D-MIND-16).
Models brain/src/noesis_brain/tools/own.py `plan_set` and brain-rs/server/src/own_tools.rs. A step as
the model sends it: its text and state when they are strings. `strip` is Python's `str.strip`, given.
-/
namespace ChatPlan

structure Raw where
  text : Option String
  state : Option String

structure Step where
  text : String
  state : String
deriving DecidableEq

def states : List String := ["todo", "doing", "done"]

/-- One step: a non-blank text of at most 80 characters and a known state. -/
def step (strip : String → String) (r : Raw) : Option Step :=
  match r.text, r.state with
  | some t, some s =>
    if strip t ≠ "" ∧ t.length ≤ 80 ∧ s ∈ states then some { text := strip t, state := s } else none
  | _, _ => none

def all (strip : String → String) : List Raw → Option (List Step)
  | [] => some []
  | r :: rs =>
    match step strip r, all strip rs with
    | some x, some xs => some (x :: xs)
    | _, _ => none

/-- `plan_set`: 1 to 10 steps, every one good, or nothing is shown. -/
def planSet (strip : String → String) (rs : List Raw) : Option (List Step) :=
  if 1 ≤ rs.length ∧ rs.length ≤ 10 then all strip rs else none

theorem all_keeps_length (strip) :
    ∀ (rs : List Raw) (xs : List Step), all strip rs = some xs → xs.length = rs.length := by
  intro rs
  induction rs with
  | nil => intro xs h; simp [all] at h; simp [← h]
  | cons r rs ih =>
    intro xs h
    simp only [all] at h
    split at h
    · rename_i x ys _ hys
      cases h
      simp [ih ys hys]
    · cases h

theorem all_steps_good (strip) :
    ∀ (rs : List Raw) (xs : List Step), all strip rs = some xs →
      ∀ x ∈ xs, x.text ≠ "" ∧ x.state ∈ states := by
  intro rs
  induction rs with
  | nil => intro xs h x hx; simp [all] at h; subst h; cases hx
  | cons r rs ih =>
    intro xs h x hx
    simp only [all] at h
    split at h
    · rename_i y ys hy hys
      cases h
      cases hx with
      | head =>
        unfold step at hy
        split at hy
        · split at hy
          · rename_i hc
            cases hy
            exact ⟨hc.1, hc.2.2⟩
          · cases hy
        · cases hy
      | tail _ hm => exact ih ys hys x hm
    · cases h

/-- P-CHATPLAN-01: what is shown has 1 to 10 steps, as many as were sent, each with a non-empty text
and a known state. -/
theorem shown_is_a_list (strip) (rs : List Raw) (xs : List Step) (h : planSet strip rs = some xs) :
    xs.length = rs.length ∧ 1 ≤ xs.length ∧ xs.length ≤ 10 ∧ ∀ x ∈ xs, x.text ≠ "" ∧ x.state ∈ states := by
  unfold planSet at h
  split at h
  · rename_i hc
    have hl := all_keeps_length strip rs xs h
    exact ⟨hl, hl ▸ hc.1, hl ▸ hc.2, all_steps_good strip rs xs h⟩
  · cases h

/-- P-CHATPLAN-01: one bad step and nothing is shown. -/
theorem one_bad_step_shows_nothing (strip) (before after : List Raw) (bad : Raw)
    (h : step strip bad = none) : planSet strip (before ++ bad :: after) = none := by
  have : all strip (before ++ bad :: after) = none := by
    induction before with
    | nil => simp [all, h]
    | cons r rs ih =>
      show all strip (r :: (rs ++ bad :: after)) = none
      simp only [all]
      rw [ih]
      cases step strip r <;> rfl
  simp [planSet, this]

/-- The events of one tool call: the working messages around it. -/
def events (shown : Option (List Step)) : List String :=
  ["tool_start"] ++ (if shown.isSome then ["plan"] else []) ++ ["tool_end"]

/-- P-CHATPLAN-02: a `plan` event stands only inside its call. -/
theorem plan_inside_its_call (shown : Option (List Step)) :
    (events shown).head? = some "tool_start" ∧ (events shown).getLast? = some "tool_end" := by
  cases shown <;> simp [events]

#print axioms shown_is_a_list
#print axioms one_bad_step_shows_nothing
#print axioms plan_inside_its_call

end ChatPlan
