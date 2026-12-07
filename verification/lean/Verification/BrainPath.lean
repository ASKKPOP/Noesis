/-
The Brain's PATH (2026-12-06). P-BRAINPATH-01…03.

  apps/nous-mac/Sources/NousMac/BrainLaunch.swift  `BrainLaunch.toolPath`, `toolFolders`

A PATH is modelled as its list of folders (the Swift code splits on ":" and drops empty
segments before this point). An app opened from the Dock inherits /usr/bin:/bin:/usr/sbin:/sbin,
so the Brain's tools found no `docker`; the Brain now gets the app's own folders, then each tool
folder they lack. Pure: no behaviour over time (TLA+ N/A, V-9.2).
-/

namespace BrainPath

/-- The app's own folders first, in their order, then each tool folder it lacks. -/
def toolPath (own tools : List String) : List String :=
  own ++ tools.filter (fun f => decide (f ∉ own))

/-- P-BRAINPATH-01: every tool folder is on the Brain's PATH. -/
theorem tool_mem (own tools : List String) (f : String) (h : f ∈ tools) :
    f ∈ toolPath own tools := by
  unfold toolPath
  by_cases hf : f ∈ own
  · exact List.mem_append_left _ hf
  · exact List.mem_append_right _ (List.mem_filter.mpr ⟨h, by simp [hf]⟩)

/-- P-BRAINPATH-02: the app's own folders come first, unchanged and in order. -/
theorem own_prefix (own tools : List String) : own <+: toolPath own tools :=
  List.prefix_append _ _

/-- P-BRAINPATH-03: only missing tool folders are added … -/
theorem added_only_missing (own tools : List String) (f : String)
    (h : f ∈ (toolPath own tools).drop own.length) : f ∈ tools ∧ f ∉ own := by
  unfold toolPath at h
  rw [List.drop_left] at h
  have := List.mem_filter.mp h
  exact ⟨this.1, by simpa using this.2⟩

/-- … each once, when the tool folders are distinct … -/
theorem added_nodup (own tools : List String) (h : tools.Nodup) :
    ((toolPath own tools).drop own.length).Nodup := by
  unfold toolPath
  rw [List.drop_left]
  exact h.filter _

/-- … and doing it again changes nothing. -/
theorem idempotent (own tools : List String) :
    toolPath (toolPath own tools) tools = toolPath own tools := by
  show toolPath own tools ++ tools.filter (fun f => decide (f ∉ toolPath own tools)) = _
  have : tools.filter (fun f => decide (f ∉ toolPath own tools)) = [] := by
    apply List.filter_eq_nil_iff.mpr
    intro f hf
    simpa using tool_mem own tools f hf
  rw [this, List.append_nil]

/-- The Dock's PATH gets the two folders it lacked, after its own. -/
example : toolPath ["/usr/bin", "/bin", "/usr/sbin", "/sbin"]
    ["/usr/local/bin", "/opt/homebrew/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"] =
    ["/usr/bin", "/bin", "/usr/sbin", "/sbin", "/usr/local/bin", "/opt/homebrew/bin"] := by decide

#print axioms tool_mem
#print axioms own_prefix
#print axioms added_only_missing
#print axioms added_nodup
#print axioms idempotent

end BrainPath
