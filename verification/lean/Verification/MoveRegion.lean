/-
Where a Nous stands is one fact (2026-12-09). P-MOVE-01, P-MOVE-02.

  grid/src/integration/nous-runner.ts   `handleMove`
  grid/src/space/map.ts                 `moveNous`
  grid/src/registry/registry.ts         `setRegion` (the roster `GET /api/v1/grid/nous` reads it)

A Grid is the map (where each Nous stands) and the roster (what it is told). A walk asks the map;
when the map moves the Nous, the roster takes the new place too. Places are numbers, a Nous is
named by a number, roads are any relation. Restarts and audits over time are
verification/tla/MoveRegion.tla; the property test runs the real Grid.
-/

namespace MoveRegion

structure Grid where
  map : Nat → Nat
  roster : Nat → Nat

/-- The roads: a walk from `a` to `b` is possible. -/
abbrev Roads := Nat → Nat → Bool

/-- `moveNous`: a road to a place it is not at. -/
def goes (roads : Roads) (g : Grid) (n t : Nat) : Bool := t != g.map n && roads (g.map n) t

def set (f : Nat → Nat) (n t : Nat) : Nat → Nat := fun m => if m = n then t else f m

/-- `handleMove`: the map moves it, and the roster follows. -/
def walk (roads : Roads) (g : Grid) (n t : Nat) : Grid :=
  if goes roads g n t then { map := set g.map n t, roster := set g.roster n t } else g

def agrees (g : Grid) : Prop := ∀ n, g.roster n = g.map n

/-- P-MOVE-01: a walk keeps the roster on the map. -/
theorem walk_keeps_roster (roads : Roads) (g : Grid) (n t : Nat) (h : agrees g) :
    agrees (walk roads g n t) := by
  intro m
  unfold walk
  split
  · show set g.roster n t m = set g.map n t m
    unfold set
    split
    · rfl
    · exact h m
  · exact h m

/-- P-MOVE-01: so does any number of walks. -/
theorem walks_keep_roster (roads : Roads) (g : Grid) (h : agrees g) (ws : List (Nat × Nat)) :
    agrees (ws.foldl (fun g w => walk roads g w.1 w.2) g) := by
  induction ws generalizing g with
  | nil => exact h
  | cons w rest ih => exact ih _ (walk_keeps_roster roads g w.1 w.2 h)

/-- P-MOVE-02: a walk moves the Nous exactly when there is a road to a place it is not at. -/
theorem walk_moves_iff (roads : Roads) (g : Grid) (n t : Nat) :
    (walk roads g n t).map n = (if goes roads g n t then t else g.map n) := by
  unfold walk
  split <;> simp [set]

/-- P-MOVE-02: a walk never moves another Nous. -/
theorem walk_moves_only_the_walker (roads : Roads) (g : Grid) (n t m : Nat) (other : m ≠ n) :
    (walk roads g n t).map m = g.map m ∧ (walk roads g n t).roster m = g.roster m := by
  unfold walk
  split <;> simp [set, other]

end MoveRegion

#print axioms MoveRegion.walk_keeps_roster
#print axioms MoveRegion.walks_keep_roster
#print axioms MoveRegion.walk_moves_iff
#print axioms MoveRegion.walk_moves_only_the_walker
