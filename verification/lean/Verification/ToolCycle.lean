/-
The tool cycle in the Rust Brain (port piece P4L step 5b).
P-TOOLLOOP-01, P-TOOLLOOP-02, P-TOOLLOOP-03.

  brain-rs/server/src/tool_loop.rs  `tool_cycle_due`, `run_tools`, `tool_cycle`

The trigger, the loop's turn bound and the memory it keeps, as pure functions. Cycles over time
(running across ticks, the model going down) are verification/tla/ToolCycle.tla.
-/

namespace ToolCycle

/-! ### P-TOOLLOOP-02 — when a cycle starts -/

/-- `tool_cycle_due`: tools, 50 ticks since the last cycle, curiosity (×10,000) at 6,000 or more. -/
def due (hasTools : Bool) (tick last curiosity : Int) : Bool :=
  hasTools && decide (tick - last ≥ 50) && decide (curiosity ≥ 6000)

theorem no_tools_no_cycle (t l c : Int) : due false t l c = false := by simp [due]

theorem spaced (h : Bool) (t l c : Int) (hd : due h t l c = true) : t ≥ l + 50 := by
  simp [due] at hd; omega

theorem curious (h : Bool) (t l c : Int) (hd : due h t l c = true) : c ≥ 6000 := by
  simp [due] at hd; omega

/-! ### P-TOOLLOOP-01 — the loop -/

inductive Reply where
  | text | tools
  deriving DecidableEq

/-- How many model turns a loop of at most `max` turns makes over the model's replies: it stops at
the first text reply, or after `max` turns. -/
def turns : Nat → List Reply → Nat
  | 0, _ => 0
  | _, [] => 0
  | n + 1, .text :: _ => 1
  | n + 1, .tools :: rest => 1 + turns n rest

theorem turns_bounded (max : Nat) (rs : List Reply) : turns max rs ≤ max := by
  induction max generalizing rs with
  | zero => simp [turns]
  | succ n ih =>
    cases rs with
    | nil => simp [turns]
    | cons r rest =>
      cases r with
      | text => simp [turns]
      | tools => simp only [turns]; have := ih rest; omega

theorem text_ends (max : Nat) (rest : List Reply) (h : 0 < max) : turns max (.text :: rest) = 1 := by
  cases max with
  | zero => omega
  | succ n => rfl

/-- A blocked call's output, which goes back to the model; the tool never runs. -/
def blockedOutput (reason : List Char) : List Char := "blocked: ".toList ++ reason

theorem blocked_marked (r : List Char) : "blocked: ".toList <+: blockedOutput r := List.prefix_append _ _

/-! ### P-TOOLLOOP-03 — what the cycle keeps -/

/-- `f"Researched ({topic}): {text}"[:1000]`, as characters; nothing for an empty text. -/
def kept (topic text : List Char) : Option (List Char) :=
  if text = [] then none else some (("Researched (".toList ++ topic ++ "): ".toList ++ text).take 1000)

theorem kept_bounded (topic text : List Char) (m : List Char) (h : kept topic text = some m) : m.length ≤ 1000 := by
  unfold kept at h; split at h
  · simp at h
  · injection h with h; rw [← h]; exact List.length_take_le _ _

theorem empty_keeps_nothing (topic : List Char) : kept topic [] = none := by simp [kept]

#print axioms no_tools_no_cycle
#print axioms spaced
#print axioms curious
#print axioms turns_bounded
#print axioms text_ends
#print axioms blocked_marked
#print axioms kept_bounded
#print axioms empty_keeps_nothing

end ToolCycle
