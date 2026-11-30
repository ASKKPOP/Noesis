/-
Model of a passport's standing, as the Portal identity service computes it (D-V3-48, Genesis
Immigration Center, Area A).

  grid/src/portal-identity/standing.ts   `isUnfrozen`, `isInForce`, `computeStanding`

A Civic-DID row is its Grid (`grid_name`), its `status` and its `frozen` column. `status` is
`active`, `revoked` or anything else (`other`); `frozen` is plainly 0 (`zero`), 1 (`one`) or anything
else (`other`: null, a surprise value). The code is fail-closed: only `zero` is "not frozen".
`exists` is the Portal knowing the DID (an account, or any Civic-DID row, or a recorded exile).
Sorting and removing repeats (`sortedUnique` in the code) does not change which Grids are listed;
the property tests check that part on the real code. Nothing here is bounded.

The lifecycle (Issue, Freeze, Revoke, Sanction over time) is modelled by the border's TLA+ spec
(verification/tla/Immigration.tla, Task B5); this file is the rule itself.
-/

namespace ImmigrationStanding

inductive Status where
  | active | revoked | other
  deriving DecidableEq, Repr

inductive Frozen where
  | zero | one | other
  deriving DecidableEq, Repr

structure CitizenshipRow where
  grid_name : String
  status : Status
  frozen : Frozen
  deriving DecidableEq, Repr

/-- `isUnfrozen`: not frozen only when the column plainly says 0. -/
def isUnfrozen (f : Frozen) : Bool := f == .zero

/-- `isInForce`: status exactly active and not frozen. -/
def isInForce (r : CitizenshipRow) : Bool := r.status == .active && isUnfrozen r.frozen

/-- `computeStanding(...).exists`. -/
def exists_ (accountKnown : Bool) (rows : List CitizenshipRow) (registerRows : Nat) : Bool :=
  accountKnown || !rows.isEmpty || registerRows != 0

/-- `computeStanding(...).citizenOf` (before sorting / removing repeats). -/
def citizenOf (accountKnown : Bool) (rows : List CitizenshipRow) (registerRows : Nat) : List String :=
  if exists_ accountKnown rows registerRows then (rows.filter isInForce).map (·.grid_name) else []

/-- `computeStanding(...).frozenIn` (before sorting / removing repeats). -/
def frozenIn (accountKnown : Bool) (rows : List CitizenshipRow) (registerRows : Nat) : List String :=
  if exists_ accountKnown rows registerRows then (rows.filter (fun r => !isUnfrozen r.frozen)).map (·.grid_name) else []

/-- P-IMM-01: standing never reports a Grid in citizenOf without an in-force Civic-DID row
(status active, frozen 0) for that Grid. -/
theorem citizenOf_has_in_force_row (acc : Bool) (rows : List CitizenshipRow) (n : Nat) (g : String)
    (h : g ∈ citizenOf acc rows n) :
    ∃ r ∈ rows, r.grid_name = g ∧ r.status = .active ∧ r.frozen = .zero := by
  unfold citizenOf at h
  split at h
  · simp only [List.mem_map, List.mem_filter] at h
    obtain ⟨r, ⟨hr, hf⟩, rfl⟩ := h
    simp only [isInForce, isUnfrozen, Bool.and_eq_true, beq_iff_eq] at hf
    exact ⟨r, hr, rfl, hf.1, hf.2⟩
  · simp at h

/-- P-IMM-01, the fail-closed half: if every row of a Grid is frozen, or has an unexpected frozen
value, that Grid is never in citizenOf, whatever its status says. -/
theorem frozen_grid_not_citizen (acc : Bool) (rows : List CitizenshipRow) (n : Nat) (g : String)
    (h : ∀ r ∈ rows, r.grid_name = g → r.frozen ≠ .zero) : g ∉ citizenOf acc rows n := by
  intro hg
  obtain ⟨r, hr, hgr, _, hz⟩ := citizenOf_has_in_force_row acc rows n g hg
  exact h r hr hgr hz

/-- An unknown DID (no account, no row, no exile) is a citizen of nowhere and frozen nowhere. -/
theorem unknown_has_no_standing : citizenOf false [] 0 = [] ∧ frozenIn false [] 0 = [] := by
  simp [citizenOf, frozenIn, exists_]

/-- Completeness: every in-force row's Grid is listed (a citizen is never turned away as a
non-citizen by this rule). -/
theorem in_force_row_listed (acc : Bool) (rows : List CitizenshipRow) (n : Nat) (r : CitizenshipRow)
    (hr : r ∈ rows) (hf : isInForce r = true) : r.grid_name ∈ citizenOf acc rows n := by
  have hne : rows.isEmpty = false := by
    cases rows with
    | nil => simp at hr
    | cons _ _ => rfl
  have hex : exists_ acc rows n = true := by simp [exists_, hne]
  unfold citizenOf
  rw [if_pos hex]
  exact List.mem_map.mpr ⟨r, List.mem_filter.mpr ⟨hr, hf⟩, rfl⟩

#print axioms citizenOf_has_in_force_row
#print axioms frozen_grid_not_citizen
#print axioms unknown_has_no_standing
#print axioms in_force_row_listed

end ImmigrationStanding
