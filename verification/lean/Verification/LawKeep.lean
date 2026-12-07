/-! Laws that survive a Grid restart (P-LAWKEEP-01, P-LAWKEEP-02, P-LAWKEEP-03, P-LAWKEEP-04), for every sequence of changes, nothing bounded.

Mirrors `grid/src/logos/law-store.ts` (`keep`, `load`) and `LogosEngine.restore`
(`grid/src/logos/engine.ts`): a change to the engine is written to the table as a whole law or a
removal mark; a boot reads the founding laws, then the table over them. -/
namespace LawKeep

inductive Slot where
  | unset
  | set (v : Nat)
  | removed

inductive Change where
  | set (id v : Nat)
  | remove (id : Nat)

/-- The engine after one change (`addLaw`/`amendLaw` set, `removeLaw` removes). -/
def memStep (m : Nat → Option Nat) : Change → Nat → Option Nat
  | .set i v => fun j => if j = i then some v else m j
  | .remove i => fun j => if j = i then none else m j

/-- The table after the write for one change (`LawStore.keep`). -/
def tableStep (t : Nat → Slot) : Change → Nat → Slot
  | .set i v => fun j => if j = i then .set v else t j
  | .remove i => fun j => if j = i then .removed else t j

/-- A boot: the founding laws, with the table read over them (`LogosEngine.restore`). -/
def boot (founding : Nat → Option Nat) (t : Nat → Slot) : Nat → Option Nat := fun j =>
  match t j with
  | .unset => founding j
  | .set v => some v
  | .removed => none

def empty : Nat → Slot := fun _ => .unset

/-- One change keeps the table and the engine in step. -/
theorem step_kept (founding : Nat → Option Nat) (m : Nat → Option Nat) (t : Nat → Slot)
    (h : boot founding t = m) (c : Change) :
    boot founding (tableStep t c) = memStep m c := by
  subst h
  funext j
  cases c with
  | set i v => by_cases hj : j = i <;> simp [boot, tableStep, memStep, hj]
  | remove i => by_cases hj : j = i <;> simp [boot, tableStep, memStep, hj]

/-- P-LAWKEEP-01/02: whatever changes are made, once their writes are done a boot gives the engine. -/
theorem kept_after_any_changes (founding : Nat → Option Nat) (cs : List Change) :
    boot founding (cs.foldl tableStep empty) = cs.foldl memStep founding := by
  have key : ∀ (cs : List Change) (m : Nat → Option Nat) (t : Nat → Slot),
      boot founding t = m → boot founding (cs.foldl tableStep t) = cs.foldl memStep m := by
    intro cs
    induction cs with
    | nil => intro m t h; exact h
    | cons c rest ih =>
      intro m t h
      exact ih _ _ (step_kept founding m t h c)
  exact key cs founding empty (by funext j; simp [boot, empty])

/-- A boot before the writes of the later changes are done gives the engine as it was after the
earlier ones: some prefix of the changes, never a mixture. -/
theorem restart_gives_a_prefix (founding : Nat → Option Nat) (cs : List Change) (k : Nat) :
    boot founding ((cs.take k).foldl tableStep empty) = (cs.take k).foldl memStep founding :=
  kept_after_any_changes founding (cs.take k)

/-- A boot after the engine is restored changes nothing: restarting twice is restarting once. -/
theorem boot_twice (founding : Nat → Option Nat) (t : Nat → Slot) :
    boot (boot founding t) t = boot founding t := by
  funext j
  cases h : t j <;> simp [boot, h]

/-- P-LAWKEEP-03: a law repealed is not brought back by the founding laws. -/
theorem removed_stays_removed (founding : Nat → Option Nat) (t : Nat → Slot) (i : Nat) :
    boot founding (tableStep t (.remove i)) i = none := by
  simp [boot, tableStep]

/-- The id a change is about. -/
def Change.id : Change → Nat
  | .set i _ => i
  | .remove i => i

/-- P-LAWKEEP-04: whatever the table holds (writes may have failed), the next change of a law makes a
boot give that law as the engine has it. -/
theorem next_change_repairs (founding m : Nat → Option Nat) (t : Nat → Slot) (c : Change) :
    boot founding (tableStep t c) c.id = memStep m c c.id := by
  cases c <;> simp [boot, tableStep, memStep, Change.id]

/-- P-LAWKEEP-05: a voted constant is a slot that is only ever set (`keepConstant`), so after any
amendments a boot gives each constant the value the engine has. -/
theorem constants_kept (founding : Nat → Option Nat) (sets : List (Nat × Nat)) :
    boot founding ((sets.map fun s => Change.set s.1 s.2).foldl tableStep empty)
      = (sets.map fun s => Change.set s.1 s.2).foldl memStep founding :=
  kept_after_any_changes founding _

end LawKeep

#print axioms LawKeep.kept_after_any_changes
#print axioms LawKeep.restart_gives_a_prefix
#print axioms LawKeep.boot_twice
#print axioms LawKeep.removed_stays_removed
#print axioms LawKeep.next_change_repairs
#print axioms LawKeep.constants_kept
