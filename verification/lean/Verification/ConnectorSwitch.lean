/-
P-CONNSET-01..03: switching a connector from chat (D-MIND-16).
Models `my_settings_set` (both Brains), `switched_on` (brain-rs/src/mcp.rs) and
`Connectors.switching` (apps/nous-mac). A file is the list of its connectors and whether each is off.
-/
namespace ConnectorSwitch

abbrev File := List (String × Bool)

/-- `my_settings_set`: ask only about a connector in the file that is in the other state. -/
def asks (f : File) (name : String) (on : Bool) : Bool := f.contains (name, on)

/-- `Connectors.switching`: set that connector's `off`; the others stay. -/
def switching (f : File) (name : String) (on : Bool) : File :=
  f.map fun e => if e.1 = name then (e.1, !on) else e

/-- What the Brain starts. -/
def runs (f : File) : List String := (f.filter fun e => !e.2).map (·.1)

/-- P-CONNSET-01: what is asked about is set up and not already as wanted. -/
theorem asks_only_set_up (f name on) (h : asks f name on = true) : (name, on) ∈ f := by
  simpa [asks] using h

/-- P-CONNSET-03: no connector is added or removed. -/
theorem names_kept (f name on) : (switching f name on).map (·.1) = f.map (·.1) := by
  induction f with
  | nil => rfl
  | cons e rest ih =>
    simp only [switching, List.map_cons] at ih ⊢
    rw [ih]
    split <;> rfl

/-- P-CONNSET-03: every other connector is as it was. -/
theorem others_kept (f name on e) (hm : e ∈ f) (hn : e.1 ≠ name) : e ∈ switching f name on := by
  unfold switching
  exact List.mem_map.mpr ⟨e, hm, by simp [hn]⟩

/-- P-CONNSET-02: after switching off, the Brain does not start it. -/
theorem off_never_runs (f name) : name ∉ runs (switching f name false) := by
  intro h
  simp only [runs, switching, List.mem_map, List.mem_filter] at h
  obtain ⟨e, ⟨⟨o, _, ho⟩, hoff⟩, hname⟩ := h
  by_cases hn : o.1 = name
  · simp [hn] at ho
    subst ho
    simp at hoff
  · simp [hn] at ho
    subst ho
    exact hn hname

#print axioms asks_only_set_up
#print axioms names_kept
#print axioms others_kept
#print axioms off_never_runs

end ConnectorSwitch
