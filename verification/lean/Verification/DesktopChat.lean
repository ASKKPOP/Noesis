namespace DesktopChat

structure Choice where
  provider : String
  model : Option String
  server : Option (String × Nat)
  deriving DecidableEq

/-- P-DESKCHAT-01. Running inference and its endpoint must both match the current selection. -/
def ready (running : Option Choice) (selected : Choice) : Bool :=
  decide (running = some selected)

theorem send_matches_choice {running : Option Choice} {selected : Choice}
    (allowed : ready running selected = true) : running = some selected := by
  simpa [ready] using allowed

theorem mismatch_blocks {running : Option Choice} {selected : Choice}
    (different : running ≠ some selected) : ready running selected = false := by
  simp [ready, different]

/-- P-DESKCHAT-02. The launch chooses each managed field from the Desktop;
    a supplied environmental value for any of these fields is discarded. -/
def managed (field : String) : Bool :=
  field == "LLM_PROVIDER" || field == "LLM_MODEL" ||
    field == "OLLAMA_HOST" || field == "OMLX_HOST"

def launchValue (field : String) (selected inherited extra : Option String) : Option String :=
  if managed field then selected else extra.or inherited

theorem managed_value_wins (field : String) (selected inherited extra : Option String)
    (controlled : managed field = true) :
    launchValue field selected inherited extra = selected := by
  simp [launchValue, controlled]

theorem provider_and_model_ignore_environment (selected inherited extra : Option String) :
    launchValue "LLM_PROVIDER" selected inherited extra = selected ∧
    launchValue "LLM_MODEL" selected inherited extra = selected ∧
    launchValue "OLLAMA_HOST" selected inherited extra = selected ∧
    launchValue "OMLX_HOST" selected inherited extra = selected := by
  simp [launchValue, managed]

#print axioms send_matches_choice
#print axioms mismatch_blocks
#print axioms managed_value_wins
#print axioms provider_and_model_ignore_environment

end DesktopChat
