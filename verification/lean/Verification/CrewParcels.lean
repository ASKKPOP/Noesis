/-
Model of the crew-parcel table in `grid/src/civic/founding-law.ts` (D-V3-46): within one zone, the
registry parcel with sequence number i+1 is the i-th crew parcel of that zone's list (`crewParcelOf`),
and `registryParcelOf` finds a crew parcel's position. A zone's list is `l`; `lookup` and `find` are
the two directions. Which crew parcel ids are in which zone's list, and that they match the crew
model, is checked by the property tests against the published model. Nothing is bounded.
-/

namespace CrewParcels

variable {α : Type} [DecidableEq α]

/-- `crewParcelOf` within a zone: the i-th entry, if any. -/
def lookup (l : List α) (i : Nat) : Option α := l[i]?

/-- `registryParcelOf` within a zone: the first position of `c`, if any. -/
def find : List α → α → Option Nat
  | [], _ => none
  | x :: xs, c => if x = c then some 0 else (find xs c).map (· + 1)

/-- P-CREWPARCEL-01: what `find` returns, `lookup` maps back. -/
theorem lookup_find (l : List α) (c : α) (i : Nat) (h : find l c = some i) : lookup l i = some c := by
  induction l generalizing i with
  | nil => simp [find] at h
  | cons x xs ih =>
      unfold find at h
      by_cases hx : x = c
      · simp [hx] at h; subst h; simp [lookup, hx]
      · simp [hx] at h
        obtain ⟨j, hj, rfl⟩ := h
        have := ih j hj
        simpa [lookup] using this

/-- P-CREWPARCEL-01: in a list without repeats, `lookup` then `find` gives the position back. -/
theorem find_lookup (l : List α) (hn : l.Nodup) (i : Nat) (c : α) (h : lookup l i = some c) :
    find l c = some i := by
  induction l generalizing i with
  | nil => simp [lookup] at h
  | cons x xs ih =>
      have hx : x ∉ xs := (List.nodup_cons.mp hn).1
      cases i with
      | zero =>
          simp [lookup] at h
          subst h; simp [find]
      | succ j =>
          have hj : xs[j]? = some c := by simpa [lookup] using h
          have hcx : x ≠ c := by
            intro e; subst e
            exact hx (List.mem_of_getElem? hj)
          have := ih (List.nodup_cons.mp hn).2 j (by simpa [lookup] using hj)
          simp [find, hcx, this]

/-- P-CREWPARCEL-04: a crew parcel not in the list has no registry parcel. -/
theorem find_none (l : List α) (c : α) (h : c ∉ l) : find l c = none := by
  induction l with
  | nil => rfl
  | cons x xs ih =>
      have hx : x ≠ c := fun e => h (e ▸ List.mem_cons_self x xs)
      have hxs : c ∉ xs := fun m => h (List.mem_cons_of_mem x m)
      simp [find, hx, ih hxs]

omit [DecidableEq α] in
/-- P-CREWPARCEL-04: a position past the list has no crew parcel. -/
theorem lookup_past (l : List α) (i : Nat) (h : l.length ≤ i) : lookup l i = none := by
  simp [lookup, h]

/-- P-CREWPARCEL-01: two positions in a list without repeats name two different crew parcels. -/
theorem lookup_injective (l : List α) (hn : l.Nodup) (i j : Nat) (c : α)
    (hi : lookup l i = some c) (hj : lookup l j = some c) : i = j := by
  have a := find_lookup l hn i c hi
  have b := find_lookup l hn j c hj
  rw [a] at b
  exact Option.some.inj b

/-! ## The Genesis table itself (P-CREWPARCEL-02, P-CREWPARCEL-03)

Copied from `GENESIS_CREW_PARCELS`; the property tests check the TypeScript table equals the crew model.
These facts are proved by computation on the actual table. -/

def genesisTable : List (String × List String) := [
  ("government_quarter", ["hub"]),
  ("infrastructure", ["F-01-d1", "F-02-d1", "F-03-d1", "F-04-d1"]),
  ("business", ["B-01-d1", "B-02-d1", "B-03-d1", "B-04-d1", "B-05-d1", "B-06-d1", "B-07-d1", "B-08-d1"]),
  ("shopping", ["C-01-d1", "C-02-d1", "C-03-d1", "C-04-d1", "C-05-d1", "C-06-d1", "C-07-d1", "C-08-d1"]),
  ("manufacture", ["E-01-d1", "E-02-d1", "E-03-d1", "E-04-d1", "E-05-d1", "E-06-d1", "E-07-d1", "E-08-d1"]),
  ("residential", ["A-01-d1", "A-02-d1", "A-03-d1", "A-04-d1", "A-05-d1", "A-06-d1", "A-07-d1", "A-08-d1", "A-09-d1", "A-10-d1", "A-11-d1", "A-12-d1", "D-01-d1", "D-02-d1", "D-03-d1", "D-04-d1", "D-05-d1", "D-06-d1", "D-07-d1", "D-08-d1", "D-09-d1", "D-10-d1", "D-11-d1", "D-12-d1"])]

/-- The founding seed plan: parcels per zone (`GENESIS_CORE_SEED_PLAN`). -/
def seedPlan : List (String × Nat) := [("government_quarter", 1), ("infrastructure", 4), ("business", 8), ("shopping", 8), ("manufacture", 8), ("residential", 24)]

/-- P-CREWPARCEL-03: per zone, as many crew parcels as the plan seeds. -/
theorem counts_match : genesisTable.map (fun (z, l) => (z, l.length)) = seedPlan := by decide

/-- P-CREWPARCEL-03: every crew parcel is listed once, across all zones (53 in all). -/
theorem all_distinct : (genesisTable.flatMap (·.2)).Nodup ∧ (genesisTable.flatMap (·.2)).length = 53 := by decide

/-- The wing a crew parcel id names (its first letter), or the hub. -/
def wingOf (c : String) : String := if c = "hub" then "hub" else (c.take 1)

/-- P-CREWPARCEL-02: each zone holds only its own wing's parcels; homes are wing A, then wing D. -/
theorem zone_governmentquarter : ((genesisTable.lookup "government_quarter").getD []).all (fun c => wingOf c = "hub") = true := by decide
theorem zone_infrastructure : ((genesisTable.lookup "infrastructure").getD []).all (fun c => wingOf c = "F") = true := by decide
theorem zone_business : ((genesisTable.lookup "business").getD []).all (fun c => wingOf c = "B") = true := by decide
theorem zone_shopping : ((genesisTable.lookup "shopping").getD []).all (fun c => wingOf c = "C") = true := by decide
theorem zone_manufacture : ((genesisTable.lookup "manufacture").getD []).all (fun c => wingOf c = "E") = true := by decide
theorem zone_residential :
    (((genesisTable.lookup "residential").getD []).take 12).all (fun c => wingOf c = "A") = true ∧
    (((genesisTable.lookup "residential").getD []).drop 12).all (fun c => wingOf c = "D") = true := by decide

end CrewParcels

#print axioms CrewParcels.lookup_find
#print axioms CrewParcels.find_lookup
#print axioms CrewParcels.find_none
#print axioms CrewParcels.lookup_past
#print axioms CrewParcels.lookup_injective
#print axioms CrewParcels.counts_match
#print axioms CrewParcels.all_distinct
#print axioms CrewParcels.zone_residential
