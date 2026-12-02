/-
The Nous app installs the Brain by itself (operator 2026-12-02). P-BRAININST-02, -03, -04.

  apps/nous-mac/Sources/NousMac/BrainRelease.swift  `newest`, `entriesAreSafe`, `settings(_:after:)`

A release is reduced to its version (major·minor·patch folded into one ordered number), whether it
is a draft, and whether it carries both files. A tar entry is its list of path segments ("/x" splits
to ["", "x"]). The pipeline over time (signature, failures, no downgrade) is the TLA+ spec
verification/tla/BrainInstall.tla; the property tests run the real Swift code.
-/

namespace BrainInstall

structure Release where
  ver : Nat
  draft : Bool
  complete : Bool
  deriving DecidableEq, Repr

def eligible (r : Release) : Bool := !r.draft && r.complete

/-- `newest`: the eligible release with the highest version. -/
def newest : List Release → Option Release
  | [] => none
  | r :: rs =>
    match newest rs with
    | none => if eligible r then some r else none
    | some b => if eligible r && b.ver < r.ver then some r else some b

/-- P-BRAININST-02: what `newest` picks is in the list, is not a draft, has both files, and no
eligible release in the list is newer. -/
theorem newest_sound : ∀ (rs : List Release) (r : Release), newest rs = some r →
    r ∈ rs ∧ eligible r = true ∧ ∀ o ∈ rs, eligible o = true → o.ver ≤ r.ver := by
  intro rs
  induction rs with
  | nil => intro r h; simp [newest] at h
  | cons x xs ih =>
    intro r h
    simp only [newest] at h
    split at h
    · rename_i hn
      split at h
      · cases h
        refine ⟨by simp, by assumption, ?_⟩
        intro o ho he
        simp at ho
        rcases ho with rfl | ho
        · exact Nat.le_refl _
        · cases hp : newest xs with
          | none =>
            exfalso
            -- an eligible element makes `newest` return something
            have : ∀ (ys : List Release), (∃ y ∈ ys, eligible y = true) → newest ys ≠ none := by
              intro ys
              induction ys with
              | nil => intro ⟨_, hy, _⟩; simp at hy
              | cons z zs ihz =>
                intro ⟨y, hy, hey⟩
                simp only [newest]
                split
                · rename_i hz
                  simp at hy
                  rcases hy with rfl | hy
                  · simp [hey]
                  · exact absurd hz (ihz ⟨y, hy, hey⟩)
                · split <;> simp
            exact this xs ⟨o, ho, he⟩ hp
          | some b => rw [hp] at hn; cases hn
      · cases h
    · rename_i b hb
      obtain ⟨hbm, hbe, hbmax⟩ := ih b hb
      split at h
      · rename_i hc
        cases h
        simp at hc
        refine ⟨by simp, hc.1, ?_⟩
        intro o ho he
        simp at ho
        rcases ho with rfl | ho
        · exact Nat.le_refl _
        · have := hbmax o ho he; omega
      · rename_i hc
        cases h
        refine ⟨by simp [hbm], hbe, ?_⟩
        intro o ho he
        simp at ho
        rcases ho with rfl | ho
        · simp [he] at hc; omega
        · exact hbmax o ho he

/-- `entriesAreSafe` on path segments. -/
def entrySafe (e : List String) : Bool := e.head? == some "brain" && !e.contains ".."
def entriesSafe (es : List (List String)) : Bool := !es.isEmpty && es.all entrySafe

/-- P-BRAININST-03: an accepted archive has entries, each starts in `brain/` (so none is absolute,
whose first segment is ""), and none has a `..` segment. -/
theorem entries_safe_sound (es : List (List String)) (h : entriesSafe es = true) :
    es ≠ [] ∧ ∀ e ∈ es, e.head? = some "brain" ∧ ".." ∉ e := by
  simp [entriesSafe, entrySafe, List.all_eq_true] at h
  refine ⟨by intro hn; simp [hn] at h, ?_⟩
  intro e he
  have := h.2 e he
  exact ⟨by simpa using this.1, by simpa using this.2⟩

theorem absolute_refused (rest : List String) (es : List (List String)) (h : ("" :: rest) ∈ es) :
    entriesSafe es = false := by
  cases hs : entriesSafe es
  · rfl
  · have := (entries_safe_sound es hs).2 _ h
    simp at this

structure Settings where
  brainDir : String
  pythonPath : String
  managed : String
  configPath : String
  other : Nat
  deriving DecidableEq, Repr

/-- `settings(_:after:)`. -/
def after (s : Settings) : Option (String × String) → Settings
  | none => s
  | some (tag, dir) => { s with brainDir := dir, pythonPath := ".venv/bin/python", managed := tag }

/-- P-BRAININST-04: a failed install leaves every setting as it was. -/
theorem failed_changes_nothing (s : Settings) : after s none = s := rfl

/-- A finished install switches the Brain and touches nothing else (the Nous chosen, the rest). -/
theorem finished_switches_only_brain (s : Settings) (tag dir : String) :
    (after s (some (tag, dir))).brainDir = dir ∧ (after s (some (tag, dir))).managed = tag ∧
    (after s (some (tag, dir))).configPath = s.configPath ∧ (after s (some (tag, dir))).other = s.other :=
  ⟨rfl, rfl, rfl, rfl⟩

end BrainInstall

#print axioms BrainInstall.newest_sound
#print axioms BrainInstall.entries_safe_sound
#print axioms BrainInstall.absolute_refused
#print axioms BrainInstall.failed_changes_nothing
#print axioms BrainInstall.finished_switches_only_brain
