/-
Model of the parcel registry recording the Grid Builder Crew's rooms (D-V3-46, operator
2026-11-29, "Registry = crew rooms").

  grid/src/civic/founding-law.ts      `crewBuiltStructureOf`, `foundingStructureOf`
  grid/src/civic/parcel-store.ts      `reconcileCrewBuilt`, `returnedStructureSql`,
                                      `buildGenesisCoreParcels` (per-zone numbering)
  grid/src/civic/parcel-registry.ts   `build`, `purchase`, `reclaimToTreasury`

A parcel is its owner (`ownerDid`, `none` = unowned), its structure (`st`: none, the crew's
founding room, or one its owner built) and whether the crew built a room there (`crew`, i.e.
`crewBuiltStructureOf(id) !== null`). Which ids are crew-built, and which type each room is,
is checked by the property tests on the real table. Nothing here is bounded.
-/

namespace CrewBuilt

inductive St where
  | none | founding | owner
  deriving DecidableEq, Repr

structure Parcel where
  ownerDid : Option Nat
  st : St
  crew : Bool
  deriving DecidableEq, Repr

/-- `reconcileCrewBuilt` on one parcel: a crew room with no structure and no owner gets built. -/
def reconcile1 (p : Parcel) : Parcel :=
  if p.crew = true ∧ p.st = .none ∧ p.ownerDid = none then { p with st := .founding } else p

/-- `reconcileCrewBuilt` on the registry. -/
def reconcile (l : List Parcel) : List Parcel := l.map reconcile1

/-- `ParcelRegistry.build` by the owner: succeeds only on an owned parcel with no structure. -/
def build (p : Parcel) : Option Parcel :=
  if p.ownerDid.isSome ∧ p.st = .none then some { p with st := .owner } else none

/-- `ParcelRegistry.purchase` by Nous `n`: only an unowned parcel. -/
def buy (p : Parcel) (n : Nat) : Parcel :=
  if p.ownerDid = none then { p with ownerDid := some n } else p

/-- A reclaim or a gift (`reclaimToTreasury`, `returnedStructureSql`): no owner; a crew room
returns as built, land the owner built on returns empty. -/
def reclaim (p : Parcel) : Parcel :=
  { p with ownerDid := none, st := if p.crew then .founding else .none }

/-- P-CREWBUILT-01: after reconcile, a crew-built parcel with no structure was owned. -/
theorem reconcile_builds_crew (l : List Parcel) (p : Parcel) (h : p ∈ reconcile l)
    (hc : p.crew = true) (hs : p.st = .none) : p.ownerDid.isSome := by
  simp only [reconcile, List.mem_map] at h
  obtain ⟨q, _, rfl⟩ := h
  unfold reconcile1 at hc hs ⊢
  by_cases hq : q.crew = true ∧ q.st = .none ∧ q.ownerDid = none
  · simp [hq] at hs
  · simp only [hq, if_false] at hc hs ⊢
    cases ho : q.ownerDid with
    | none => exact absurd ⟨hc, hs, ho⟩ hq
    | some _ => rfl

/-- P-CREWBUILT-02: a build succeeds only on a parcel with no structure. -/
theorem build_only_on_empty (p q : Parcel) (h : build p = some q) : p.st = .none := by
  unfold build at h
  by_cases hb : p.ownerDid.isSome ∧ p.st = .none
  · exact hb.2
  · simp [hb] at h

/-- P-CREWBUILT-02: after reconcile, an owner can build on a crew-built parcel only if it was
already owned before reconcile (left alone); otherwise every buildable parcel is empty land. -/
theorem reconciled_crew_not_buildable (p : Parcel) (hc : p.crew = true) (hu : p.ownerDid = none)
    (n : Nat) : build (buy (reconcile1 p) n) = none := by
  cases hs : p.st <;> simp [reconcile1, buy, build, hc, hu, hs]

/-- P-CREWBUILT-02: a crew room that went back to the Polis cannot be built on by its next owner. -/
theorem reclaimed_crew_not_buildable (p : Parcel) (hc : p.crew = true) (n : Nat) :
    build (buy (reclaim p) n) = none := by
  simp [reclaim, buy, build, hc]

/-- P-CREWBUILT-03: reconcile never changes an owned parcel. -/
theorem reconcile_keeps_owned (p : Parcel) (h : p.ownerDid.isSome) : reconcile1 p = p := by
  unfold reconcile1
  cases ho : p.ownerDid with
  | none => simp [ho] at h
  | some _ => simp

/-- P-CREWBUILT-03: reconcile never changes an existing structure. -/
theorem reconcile_keeps_structure (p : Parcel) (h : p.st ≠ .none) : reconcile1 p = p := by
  unfold reconcile1
  simp [h]

/-- P-CREWBUILT-03: reconcile ∘ reconcile = reconcile. -/
theorem reconcile_idempotent (l : List Parcel) : reconcile (reconcile l) = reconcile l := by
  simp only [reconcile, List.map_map]
  congr 1
  funext p
  simp only [Function.comp]
  unfold reconcile1
  by_cases h : p.crew = true ∧ p.st = .none ∧ p.ownerDid = none
  · simp [h]
  · simp [h]

/-! ## P-CREWBUILT-04: seeding numbers each zone across its bands

`buildGenesisCoreParcels` keeps one counter per zone: a band of `n` parcels in zone `z` takes the
next `n` sequence numbers of `z`. A parcel's id is `<grid>:<z>:<seq>`, its sector is
`360 × (seq − 1) / (parcels in z)`, its ring and price are its band's. So when a band is cut in
two in place (same zone, ring and price), the plan yields the same (zone, seq) list, in the same
order — and so the same ids, sectors, rings and prices. -/

variable {Z : Type} [DecidableEq Z]

/-- Counter `c` with zone `z` set to `v`. -/
def bump (c : Z → Nat) (z : Z) (v : Nat) : Z → Nat := fun y => if y = z then v else c y

/-- The (zone, seq) of every parcel a plan of (zone, count) bands seeds, in order. -/
def numberFrom (c : Z → Nat) : List (Z × Nat) → List (Z × Nat)
  | [] => []
  | (z, n) :: rest => (List.range n).map (fun i => (z, c z + i + 1)) ++ numberFrom (bump c z (c z + n)) rest

theorem bump_bump (c : Z → Nat) (z : Z) (a b : Nat) :
    bump (bump c z a) z b = bump c z b := by
  funext y; unfold bump; by_cases h : y = z <;> simp [h]

theorem bump_self (c : Z → Nat) (z : Z) (v : Nat) : bump c z v z = v := by simp [bump]

/-- P-CREWBUILT-04: cutting one band of zone `z` into two adjacent bands changes nothing. -/
theorem split_band (c : Z → Nat) (z : Z) (a b : Nat) (rest : List (Z × Nat)) :
    numberFrom c ((z, a) :: (z, b) :: rest) = numberFrom c ((z, a + b) :: rest) := by
  simp only [numberFrom, bump_self, bump_bump, List.range_add, List.map_append, List.map_map,
    List.append_assoc]
  congr 2
  · apply List.map_congr_left
    intro i _
    simp [Function.comp]
    omega
  · rw [Nat.add_assoc]

/-- P-CREWBUILT-04: …wherever the band sits in the plan. -/
theorem split_band_anywhere (pre rest : List (Z × Nat)) (c : Z → Nat) (z : Z) (a b : Nat) :
    numberFrom c (pre ++ (z, a) :: (z, b) :: rest) = numberFrom c (pre ++ (z, a + b) :: rest) := by
  induction pre generalizing c with
  | nil => exact split_band c z a b rest
  | cons x xs ih =>
      obtain ⟨y, n⟩ := x
      show (List.range n).map (fun i => (y, c y + i + 1)) ++ numberFrom (bump c y (c y + n)) (xs ++ (z, a) :: (z, b) :: rest)
        = (List.range n).map (fun i => (y, c y + i + 1)) ++ numberFrom (bump c y (c y + n)) (xs ++ (z, a + b) :: rest)
      rw [ih]

end CrewBuilt

#print axioms CrewBuilt.reconcile_builds_crew
#print axioms CrewBuilt.build_only_on_empty
#print axioms CrewBuilt.reconciled_crew_not_buildable
#print axioms CrewBuilt.reclaimed_crew_not_buildable
#print axioms CrewBuilt.reconcile_keeps_owned
#print axioms CrewBuilt.reconcile_keeps_structure
#print axioms CrewBuilt.reconcile_idempotent
#print axioms CrewBuilt.split_band
#print axioms CrewBuilt.split_band_anywhere
