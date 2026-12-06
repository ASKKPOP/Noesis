/-
The property cycle of a Brain on a Grid (port piece P4 PR 8c, 2026-12-06).
P-PROPERTY-04, P-PROPERTY-05, P-PROPERTY-06.

  brain/src/noesis_brain/rpc/handler.py   `_should_run_property_cycle`, `_run_property_cycle`
  brain-rs/server/src/property.rs         `Brain::property_due`, `Brain::property_cycle`

Ticks are `Int` (a restarted Grid clock goes back). One cycle at a time with slow answers is
verification/tla/PropertyCycle.tla. The property tests run the real code; these are statements
about this model.
-/

namespace PropertyCycle

/-- A hundred ticks between two starts. -/
def every : Int := 100

/-- A cycle may start: switched on, none running, and the spacing is over or the clock went back. -/
def startable (enabled inflight : Bool) (last tick : Int) : Bool :=
  enabled && !inflight && decide (tick < last ∨ last + every ≤ tick)

/-- P-PROPERTY-06: switched off, no cycle starts. -/
theorem off_never_starts (inflight : Bool) (last tick : Int) :
    startable false inflight last tick = false := by
  simp [startable]

/-- P-PROPERTY-04: while a cycle runs, none starts. -/
theorem one_at_a_time (enabled : Bool) (last tick : Int) :
    startable enabled true last tick = false := by
  simp [startable]

/-- P-PROPERTY-04: a start inside the spacing is refused. -/
theorem spaced (enabled inflight : Bool) (last tick : Int)
    (h : startable enabled inflight last tick = true) :
    tick < last ∨ last + every ≤ tick := by
  simp [startable] at h
  exact h.2

/-- A start the clock allows, with the cycle on and free, happens. -/
theorem starts (last tick : Int) (h : last + every ≤ tick) :
    startable true false last tick = true := by
  simp [startable]
  right; exact h

/-- What the Grid said to a write. `lost` is no answer at all. -/
inductive Reply | taken | refused | lost

/-- What the Nous remembers of a write. -/
inductive Told | done | refused | unknown

def told : Reply → Told
  | .taken => .done
  | .refused => .refused
  | .lost => .unknown

/-- Whether the Grid carried the write out, given what it said (`did` is the unknown for a lost answer). -/
def effect (r : Reply) (did : Bool) : Bool :=
  match r with
  | .taken => true
  | .refused => false
  | .lost => did

/-- P-PROPERTY-05: remembered as done only if the Grid carried it out. -/
theorem done_is_true (r : Reply) (did : Bool) (h : told r = .done) : effect r did = true := by
  cases r <;> simp_all [told, effect]

/-- P-PROPERTY-05: remembered as refused only if the Grid did not carry it out. -/
theorem refused_is_true (r : Reply) (did : Bool) (h : told r = .refused) : effect r did = false := by
  cases r <;> simp_all [told, effect]

/-- P-PROPERTY-05: a lost answer is remembered as unknown, never as refused. -/
theorem lost_is_unknown : told .lost = .unknown := rfl

/-- The writes a cycle sends: its verdict, if it has one — never more than one. -/
def writes {α : Type} (verdict : Option α) : List α := verdict.toList

/-- P-PROPERTY-04: at most one write a cycle. -/
theorem at_most_one_write {α : Type} (v : Option α) : (writes v).length ≤ 1 := by
  cases v <;> simp [writes]

/-- P-PROPERTY-04: the one write is the verdict. -/
theorem write_is_verdict {α : Type} (v : Option α) (w : α) (h : w ∈ writes v) : v = some w := by
  cases v <;> simp_all [writes]

end PropertyCycle

#print axioms PropertyCycle.off_never_starts
#print axioms PropertyCycle.one_at_a_time
#print axioms PropertyCycle.spaced
#print axioms PropertyCycle.starts
#print axioms PropertyCycle.done_is_true
#print axioms PropertyCycle.refused_is_true
#print axioms PropertyCycle.lost_is_unknown
#print axioms PropertyCycle.at_most_one_write
#print axioms PropertyCycle.write_is_verdict
