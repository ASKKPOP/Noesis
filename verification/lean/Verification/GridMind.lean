/-
The mind and the tool cycle of a Rust Brain on a Grid (port piece P4 PR 3, 2026-12-05).
P-GRIDMIND-01 … 04.

  brain-rs/src/prompts.rs           `places_from`
  brain-rs/server/src/mind.rs       `finish_decision` (speak, move)
  brain-rs/server/src/tool_loop.rs  `tool_cycle`

Region ids, tool calls and tool names are numbers here. The property tests run the real Rust code
and brain/parity/fixtures/ticks_grid_mind.json pins it to Python; these are statements about this
model. The Grid's map changing while the model thinks is verification/tla/GridMind.tla.
-/

namespace GridMind

/-- A connection: from, to, two-way. -/
abbrev Link := Nat × Nat × Bool

/-- The other end of a connection one may walk from `here`. -/
def otherEnd (here : Nat) (c : Link) : Option Nat :=
  if c.1 = here then some c.2.1
  else if c.2.1 = here ∧ c.2.2 = true then some c.1
  else none

/-- Keep the first of each. -/
def firstOfEach (acc : List Nat) : List Nat → List Nat
  | [] => acc
  | i :: rest => firstOfEach (if i ∈ acc then acc else acc ++ [i]) rest

/-- `places_from`: the listed regions at the other end of a walkable connection, never `here`. -/
def reachable (here : Nat) (regions : List Nat) (links : List Link) : List Nat :=
  firstOfEach [] ((links.filterMap (otherEnd here)).filter (fun i => decide (i ∈ regions ∧ i ≠ here)))

theorem mem_firstOfEach (l : List Nat) (acc : List Nat) (x : Nat) :
    x ∈ firstOfEach acc l ↔ x ∈ acc ∨ x ∈ l := by
  induction l generalizing acc with
  | nil => simp [firstOfEach]
  | cons i rest ih =>
    simp only [firstOfEach, ih, List.mem_cons]
    by_cases h : i ∈ acc
    · simp only [if_pos h]
      constructor
      · rintro (ha | hr)
        · exact Or.inl ha
        · exact Or.inr (Or.inr hr)
      · rintro (ha | rfl | hr)
        · exact Or.inl ha
        · exact Or.inl h
        · exact Or.inr hr
    · simp only [if_neg h, List.mem_append, List.mem_singleton]
      constructor
      · rintro ((ha | hi) | hr)
        · exact Or.inl ha
        · exact Or.inr (Or.inl hi)
        · exact Or.inr (Or.inr hr)
      · rintro (ha | hi | hr)
        · exact Or.inl (Or.inl ha)
        · exact Or.inl (Or.inr hi)
        · exact Or.inr hr

/-- P-GRIDMIND-01: a place is offered exactly when a walkable connection leads to it, the Grid
lists it, and it is not where the Nous stands. -/
theorem mem_reachable (here x : Nat) (regions : List Nat) (links : List Link) :
    x ∈ reachable here regions links ↔
      (∃ c ∈ links, otherEnd here c = some x) ∧ x ∈ regions ∧ x ≠ here := by
  simp [reachable, mem_firstOfEach, List.mem_filter, List.mem_filterMap]

/-- P-GRIDMIND-01: walkable means from here, or two-way and to here. -/
theorem otherEnd_walkable (here x : Nat) (c : Link) (h : otherEnd here c = some x) :
    (c.1 = here ∧ c.2.1 = x) ∨ (c.2.1 = here ∧ c.2.2 = true ∧ c.1 = x) := by
  unfold otherEnd at h
  split at h
  · rename_i hf
    exact Or.inl ⟨hf, by simpa using h⟩
  · split at h
    · rename_i hb
      exact Or.inr ⟨hb.1, hb.2, by simpa using h⟩
    · simp at h

inductive Reply where
  | move (to : Nat)
  | speak (text : List Char)
  | other

structure Out where
  moved : Option Nat := none
  said : Option (List Char) := none
  wanted : Option (List Char) := none

/-- `finish_decision` for a move or a speak. `places` is what was read for this decision: `none`
off a Grid, or when the Grid does not place the Nous. The text is already stripped. -/
def step (onGrid : Bool) (places : Option (List Nat)) : Reply → Out
  | .move to =>
    match onGrid, places with
    | true, some r => if to ∈ r then { moved := some to } else {}
    | _, _ => {}
  | .speak text =>
    if text = [] then {}
    else if onGrid then { said := some (text.take 500) } else { wanted := some (text.take 500) }
  | .other => {}

/-- P-GRIDMIND-01: a posted move is the asked place, on a Grid, listed in this decision's read. -/
theorem move_only_listed (onGrid : Bool) (places : Option (List Nat)) (r : Reply) (d : Nat)
    (h : (step onGrid places r).moved = some d) :
    onGrid = true ∧ r = .move d ∧ ∃ l, places = some l ∧ d ∈ l := by
  cases r with
  | other => simp [step] at h
  | speak text =>
    simp only [step] at h
    split at h
    · simp at h
    · split at h <;> simp at h
  | move to =>
    cases onGrid <;> cases places <;> simp [step] at h
    rename_i l
    split at h
    · rename_i hm
      simp at h
      subst h
      exact ⟨rfl, rfl, l, rfl, hm⟩
    · simp at h

/-- P-GRIDMIND-02: speech goes one way — said on a Grid, only remembered off it. -/
theorem speech_goes_one_way (onGrid : Bool) (places : Option (List Nat)) (text : List Char) (h : text ≠ []) :
    (step onGrid places (.speak text)).said = (if onGrid then some (text.take 500) else none) ∧
    (step onGrid places (.speak text)).wanted = (if onGrid then none else some (text.take 500)) := by
  cases onGrid <;> simp [step, h]

/-- One turn of the tool loop: calls that run, the model's text, or its failure. -/
inductive Turn where
  | asks (calls : List Nat)
  | ends
  | fails

/-- The calls that ran. -/
def ran : List Turn → List Nat
  | [] => []
  | .asks cs :: rest => cs ++ ran rest
  | .ends :: _ => []
  | .fails :: _ => []

/-- What is posted to the Grid's audit chain when the cycle ends, however it ends. -/
def mirror (onGrid : Bool) (turns : List Turn) : Option (List Nat) :=
  if onGrid = true ∧ ran turns ≠ [] then some (ran turns) else none

/-- P-GRIDMIND-03: calls made before a failure still ran, all of them and in order. -/
theorem failure_keeps_calls (calls : List (List Nat)) :
    ran (calls.map Turn.asks ++ [Turn.fails]) = calls.foldr (· ++ ·) [] := by
  induction calls with
  | nil => rfl
  | cons c cs ih => simp [ran, ih]

/-- P-GRIDMIND-03: a posted mirror is exactly what ran, on a Grid, and never empty. -/
theorem mirror_is_what_ran (onGrid : Bool) (turns : List Turn) (posted : List Nat)
    (h : mirror onGrid turns = some posted) : onGrid = true ∧ posted = ran turns ∧ posted ≠ [] := by
  unfold mirror at h
  split at h
  · rename_i hc
    simp at h
    exact ⟨hc.1, h.symm, h ▸ hc.2⟩
  · simp at h

/-- The tools a cycle is offered. -/
def offered (onGrid : Bool) (builtin connectors : List Nat) : List Nat :=
  if onGrid then builtin else builtin ++ connectors

/-- P-GRIDMIND-04: on a Grid a cycle is offered the built-in tools alone. -/
theorem grid_cycle_offers_builtin_only (builtin connectors : List Nat) (t : Nat)
    (h : t ∈ offered true builtin connectors) : t ∈ builtin := by
  simpa [offered] using h

end GridMind

#print axioms GridMind.mem_reachable
#print axioms GridMind.otherEnd_walkable
#print axioms GridMind.move_only_listed
#print axioms GridMind.speech_goes_one_way
#print axioms GridMind.failure_keeps_calls
#print axioms GridMind.mirror_is_what_ran
#print axioms GridMind.grid_cycle_offers_builtin_only
