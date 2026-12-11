/-
P-CHATNOTOOL-01: a model that cannot use tools says so (D-MIND-16).
Models brain/src/noesis_brain/rpc/handler.py `local_chat` and brain-rs/server/src/brain.rs
`chat_turn_with` / `chat_without_tools`: how a turn ends, given whether the model says it has tools and
what its tool turns did.
-/
namespace ChatNoTools

/-- How the tool turns ended, after `ran` tool calls. -/
inductive End where
  | text (said : String)
  | refused
  | failed

inductive Outcome where
  | answer (said : String)
  | noted (reply : String)
  | error

def note : String := "(My model cannot use tools, so I only talked: I looked nothing up and did nothing.)"

def noted (plain : String) (terminalVisual : Bool) : String :=
  if plain = "" then note
  else if terminalVisual then note ++ "\n\n" ++ plain
  else plain ++ "\n\n" ++ note

def turn (supports : Bool) (ran : Nat) (e : End) (plain : String) (terminalVisual : Bool) : Outcome :=
  if !supports then .noted (noted plain terminalVisual) else
  match e with
  | .text s => .answer s
  | .refused => if ran = 0 then .noted (noted plain terminalVisual) else .error
  | .failed => .error

/-- P-CHATNOTOOL-01: a noted reply comes only from a model without tools, and nothing ran. -/
theorem noted_means_no_tools (supports ran e plain terminalVisual r)
    (h : turn supports ran e plain terminalVisual = .noted r) :
    supports = false ∨ (e = .refused ∧ ran = 0) := by
  cases supports
  · exact Or.inl rfl
  · right
    cases e with
    | text s => simp [turn] at h
    | failed => simp [turn] at h
    | refused =>
      by_cases hr : ran = 0
      · exact ⟨rfl, hr⟩
      · simp [turn, hr] at h

/-- P-CHATNOTOOL-01: ordinary replies end with the note. -/
theorem noted_ends_with_note (plain : String) : ∃ before, noted plain false = before ++ note := by
  unfold noted
  split
  · exact ⟨"", by simp⟩
  · exact ⟨plain ++ "\n\n", rfl⟩

/-- P-CHATNOTOOL-01: a Rust reply with a terminal diagram keeps that reply at the end. -/
theorem noted_visual_preserves_terminal_block (plain : String) (nonempty : plain ≠ "") :
    noted plain true = note ++ "\n\n" ++ plain := by
  simp [noted, nonempty]

/-- P-CHATNOTOOL-01: a refusal after a tool ran is an error, never a claim that nothing was done. -/
theorem refusal_after_a_call_is_error (ran plain terminalVisual) (h : 0 < ran) :
    turn true ran .refused plain terminalVisual = .error := by
  have : ran ≠ 0 := Nat.pos_iff_ne_zero.mp h
  simp [turn, this]

/-- P-CHATNOTOOL-01: any other failure is an error. -/
theorem failure_is_error (ran plain terminalVisual) :
    turn true ran .failed plain terminalVisual = .error := rfl

#print axioms noted_means_no_tools
#print axioms noted_ends_with_note
#print axioms noted_visual_preserves_terminal_block
#print axioms refusal_after_a_call_is_error
#print axioms failure_is_error

end ChatNoTools
