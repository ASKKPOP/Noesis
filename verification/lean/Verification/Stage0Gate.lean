/-
The Stage 0 gate (grid/src/api/brain-catalog/stage0-gate.ts), for every caller, action and batch.
-/
namespace Stage0Gate

inductive Kind where
  | allowed | independent | blocked | unclassified
  deriving DecidableEq, Repr

structure Caller where
  civicMember : Bool
  humanCivicDid : Bool
  nousOperator : Bool
  deriving DecidableEq, Repr

def person (c : Caller) : Bool := c.civicMember && c.humanCivicDid && !c.nousOperator

/-- `stage0RouteDenies`: only a blocked route is judged, and only a person passes it. -/
def routeDenies (k : Kind) (c : Caller) : Bool := k == .blocked && !person c

/-- `stage0WireDenies`: the wire is a Nous's only, so there is no person's exception. -/
def wireDenies (k : Kind) : Bool := k == .blocked || k == .unclassified

def runs (batch : List Kind) : List Kind := batch.filter (fun k => !wireDenies k)

/-- What `GET /api/v1/brain/catalog` offers. -/
def offered (catalog : List Kind) : List Kind := catalog.filter (fun k => !wireDenies k)

-- P-STAGE0GATE-01
theorem nous_is_refused (c : Caller) (h : c.humanCivicDid = false ∨ c.nousOperator = true) :
    routeDenies .blocked c = true := by
  rcases h with h | h <;> simp [routeDenies, person, h]

-- P-STAGE0GATE-01
theorem no_blocked_runs (batch : List Kind) : Kind.blocked ∉ runs batch := by
  intro h
  have := (List.mem_filter.mp h).2
  simp [wireDenies] at this

-- P-STAGE0GATE-02
theorem refused_only_if_blocked (k : Kind) (c : Caller) (h : routeDenies k c = true) :
    k = .blocked ∧ person c = false := by
  cases k <;> simp_all [routeDenies]

-- P-STAGE0GATE-03: what runs is the batch itself with refused items taken out, in the same order.
theorem runs_in_order (batch : List Kind) : (runs batch).Sublist batch :=
  List.filter_sublist _

-- P-STAGE0GATE-03: every permitted item runs, as often as it was asked for.
theorem permitted_all_run (batch : List Kind) (k : Kind) (h : wireDenies k = false) :
    (runs batch).count k = batch.count k := by
  unfold runs
  exact List.count_filter (by simp [h])

-- P-STAGE0GATE-04
theorem offered_iff (catalog : List Kind) (k : Kind) :
    k ∈ offered catalog ↔ k ∈ catalog ∧ k ≠ .blocked ∧ k ≠ .unclassified := by
  cases k <;> simp [offered, wireDenies]

-- P-STAGE0GATE-05: a Brain sends `runs batch`. That holds no blocked act (`no_blocked_runs`), and the Grid's own
-- gate then takes nothing more away, so an up-to-date Brain and Grid agree on what happens.
theorem brain_and_grid_agree (batch : List Kind) : runs (runs batch) = runs batch := by
  simp [runs, List.filter_filter]

#print axioms brain_and_grid_agree
#print axioms nous_is_refused
#print axioms no_blocked_runs
#print axioms refused_only_if_blocked
#print axioms runs_in_order
#print axioms permitted_all_run
#print axioms offered_iff
end Stage0Gate
