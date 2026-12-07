/-! Laws that survive a Grid restart (P-LAWKEEP-01, P-LAWKEEP-02, P-LAWKEEP-03, P-LAWKEEP-04,
P-LAWKEEP-05, P-LAWKEEP-06), for every sequence of changes, nothing bounded.

Mirrors `grid/src/logos/law-store.ts` (`save`, `load`) and `LogosEngine.enact` / `amend` / `repeal` /
`restore` (`grid/src/logos/engine.ts`). A law is `some version`, no law is `none`. A change is made
only if its row is written. A row remembers the founding law it was made over. -/
namespace LawKeep

abbrev Law := Option Nat

structure Row where
  law : Law                  -- `none`: repealed
  over : Law                 -- the founding law it was made over
  superseded : Bool

abbrev Table := Nat → Option Row
abbrev Cfg := Nat → Law

structure Change where
  id : Nat
  law : Law
  stored : Bool              -- did the write succeed

def memStep (m : Nat → Law) (c : Change) : Nat → Law :=
  if c.stored then fun j => if j = c.id then c.law else m j else m

def tableStep (cfg : Cfg) (t : Table) (c : Change) : Table :=
  if c.stored then fun j => if j = c.id then some ⟨c.law, cfg c.id, false⟩ else t j else t

/-- What a boot gives for each id (`LawStore.load` + `LogosEngine.restore`). -/
def boot (cfg : Cfg) (t : Table) : Nat → Law := fun j =>
  match t j with
  | none => cfg j
  | some r => if r.superseded = false ∧ r.over = cfg j then r.law else cfg j

/-- The table after a boot: rows made over another founding law are superseded. -/
def mark (cfg : Cfg) (t : Table) : Table := fun j =>
  (t j).map fun r => if r.over = cfg j then r else { r with superseded := true }

theorem step_kept (cfg : Cfg) (m : Nat → Law) (t : Table) (h : boot cfg t = m) (c : Change) :
    boot cfg (tableStep cfg t c) = memStep m c := by
  subst h
  funext j
  cases hs : c.stored with
  | false => simp [tableStep, memStep, hs]
  | true =>
    by_cases hj : j = c.id <;> simp [boot, tableStep, memStep, hs, hj]

/-- P-LAWKEEP-01, 02, 03, 04: whatever changes are made, and whichever writes fail, a boot with the
same config gives the engine. -/
theorem kept_after_any_changes (cfg : Cfg) (cs : List Change) :
    boot cfg (cs.foldl (tableStep cfg) (fun _ => none)) = cs.foldl memStep cfg := by
  have key : ∀ (cs : List Change) (m : Nat → Law) (t : Table),
      boot cfg t = m → boot cfg (cs.foldl (tableStep cfg) t) = cs.foldl memStep m := by
    intro cs
    induction cs with
    | nil => intro m t h; exact h
    | cons c rest ih => intro m t h; exact ih _ _ (step_kept cfg m t h c)
  exact key cs cfg _ (by funext j; simp [boot])

/-- P-LAWKEEP-04: a change whose write fails changes neither the engine nor the table. -/
theorem unsaved_changes_nothing (cfg : Cfg) (m : Nat → Law) (t : Table) (id : Nat) (l : Law) :
    memStep m ⟨id, l, false⟩ = m ∧ tableStep cfg t ⟨id, l, false⟩ = t := by
  simp [memStep, tableStep]

/-- P-LAWKEEP-05: a founding law edited after the change wins. -/
theorem edit_wins (cfg : Cfg) (t : Table) (j : Nat) (r : Row) (hr : t j = some r) (h : r.over ≠ cfg j) :
    boot cfg t j = cfg j := by
  simp [boot, hr, h]

/-- P-LAWKEEP-05: and it stays won, under any later config, also the one the change was made over. -/
theorem edit_wins_for_good (edited later : Cfg) (t : Table) (j : Nat) (r : Row) (hr : t j = some r)
    (h : r.over ≠ edited j) : boot later (mark edited t) j = later j := by
  simp [boot, mark, hr, h]

/-- Marking changes nothing a boot with the same config gives. -/
theorem mark_keeps_boot (cfg : Cfg) (t : Table) : boot cfg (mark cfg t) = boot cfg t := by
  funext j
  cases hr : t j with
  | none => simp [boot, mark, hr]
  | some r =>
    by_cases h : r.over = cfg j <;> simp [boot, mark, hr, h]

/-- P-LAWKEEP-06: a voted constant is a slot that is only ever set (`saveConstant`), so whichever
writes fail, a boot gives each constant the value in force. -/
theorem constants_kept (defaults : Cfg) (sets : List (Nat × Nat × Bool)) :
    boot defaults ((sets.map fun s => ⟨s.1, some s.2.1, s.2.2⟩ : List Change).foldl (tableStep defaults) (fun _ => none))
      = (sets.map fun s => ⟨s.1, some s.2.1, s.2.2⟩ : List Change).foldl memStep defaults :=
  kept_after_any_changes defaults _

end LawKeep

#print axioms LawKeep.kept_after_any_changes
#print axioms LawKeep.unsaved_changes_nothing
#print axioms LawKeep.edit_wins
#print axioms LawKeep.edit_wins_for_good
#print axioms LawKeep.mark_keeps_boot
#print axioms LawKeep.constants_kept
