namespace Verification.GenesisStarter

abbrev Starter := Fin 5

structure Editor where
  selected : Starter
  drafts : Starter → String
  scheduled : Nat

def select (s : Editor) (i : Starter) : Editor :=
  { s with selected := i }

def edit (s : Editor) (text : String) : Editor :=
  { s with drafts := fun i => if i = s.selected then text else s.drafts i }

structure Document where
  starter : Starter
  text : String
  officialSource : Starter
deriving DecidableEq

def download (s : Editor) (sources : Starter → Starter) : Editor × Document :=
  (s, ⟨s.selected, s.drafts s.selected, sources s.selected⟩)

-- P-START-01. Selection retains the local drafts and never schedules one.
theorem selection_keeps_drafts (s : Editor) (i : Starter) :
    (select s i).selected = i ∧ (select s i).drafts = s.drafts ∧
      (select s i).scheduled = s.scheduled := by
  simp [select]

theorem edit_only_selected (s : Editor) (text : String) (other : Starter)
    (h : other ≠ s.selected) :
    (edit s text).drafts s.selected = text ∧ (edit s text).drafts other = s.drafts other ∧
      (edit s text).scheduled = s.scheduled := by
  simp [edit, h]

theorem export_selected_with_official_source (s : Editor) (sources : Starter → Starter) :
    (download s sources).1 = s ∧
      (download s sources).2.starter = s.selected ∧
      (download s sources).2.text = s.drafts s.selected ∧
      (download s sources).2.officialSource = sources s.selected := by
  simp [download]

#print axioms selection_keeps_drafts
#print axioms edit_only_selected
#print axioms export_selected_with_official_source

end Verification.GenesisStarter
