/-
  P-INSPNOTE-01 — the Portal administrator's note with an inspection verdict (audit C2, 2026-12-11).
  Model of `portalVerdictNoteOk` in `grid/src/civic/inspection-note.ts` (mirrored by the dashboard's
  `canSendVerdict`). A note is modelled by its length and whether it has anything besides spaces;
  the real code reads both off the string (`note.length`, `note.trim().length > 0`).
-/
namespace InspectionNote

inductive Verdict where
  | pass | fail
  deriving DecidableEq, Repr

structure Note where
  len : Nat
  nonBlank : Bool
  deriving DecidableEq, Repr

def maxLen : Nat := 500

def noteOk (v : Verdict) (n : Note) : Bool :=
  decide (n.len ≤ maxLen) && (v == .pass || n.nonBlank)

/-- A pass takes any note within the limit, the empty one included. -/
theorem pass_ok_iff (n : Note) : noteOk .pass n = true ↔ n.len ≤ maxLen := by
  simp [noteOk]

/-- A fail needs a note that says something, within the limit. -/
theorem fail_ok_iff (n : Note) : noteOk .fail n = true ↔ n.len ≤ maxLen ∧ n.nonBlank = true := by
  simp [noteOk]

/-- The empty note is enough for a pass and never for a fail. -/
theorem empty_note : noteOk .pass ⟨0, false⟩ = true ∧ noteOk .fail ⟨0, false⟩ = false := by
  decide

/-- Whatever note a fail accepts, a pass accepts too. -/
theorem fail_implies_pass (n : Note) (h : noteOk .fail n = true) : noteOk .pass n = true := by
  rw [fail_ok_iff] at h
  exact (pass_ok_iff n).mpr h.1

end InspectionNote

#print axioms InspectionNote.pass_ok_iff
#print axioms InspectionNote.fail_ok_iff
#print axioms InspectionNote.empty_note
#print axioms InspectionNote.fail_implies_pass
