/-
Polis Zone-Set Governance state machine (D-V3-40 / Phase 57).
P-ZONE-01, P-ZONE-02, P-ZONE-03, P-ZONE-04, P-ZONE-05.

  grid/src/zoning/zone-registry.ts
  grid/src/zoning/zone-types.ts
-/

namespace ZoneRegistry

inductive ZoneKind where
  | home
  | business
  | civic
  deriving DecidableEq, Repr

structure Zone where
  zoneId : Nat
  labelId : Nat
  kind : ZoneKind
  baseTaxBps : Nat
  taxOverrideBps : Option Nat
  forSale : Bool
  template : Bool
  deriving DecidableEq, Repr

structure GridState where
  zones : List Zone
  occupiedZones : List Nat
  residentCount : Nat
  deriving DecidableEq, Repr

/-- Exact mirror of `for_sale: kind !== 'civic'` in `zone-registry.ts`. -/
def forSaleOfKind (k : ZoneKind) : Bool :=
  k != .civic

/-- Exact mirror of `ZoneRegistry.taxModifierBps` / `current_tax_modifier_bps`. -/
def effectiveTaxBps (z : Zone) : Nat :=
  match z.taxOverrideBps with
  | some bps => bps
  | none => z.baseTaxBps

def hasZone (gs : GridState) (zid : Nat) : Bool :=
  gs.zones.any (fun z => z.zoneId == zid)

def homeZoneCount (zones : List Zone) : Nat :=
  (zones.filter (fun z => z.kind == .home)).length

/-- Six-zone template baseline (D-V3-40). -/
def templateZones : List Zone := [
  { zoneId := 0, labelId := 0, kind := .business, baseTaxBps := 0,   taxOverrideBps := none, forSale := true,  template := true },
  { zoneId := 1, labelId := 1, kind := .business, baseTaxBps := 100, taxOverrideBps := none, forSale := true,  template := true },
  { zoneId := 2, labelId := 2, kind := .business, baseTaxBps := 0,   taxOverrideBps := none, forSale := true,  template := true },
  { zoneId := 3, labelId := 3, kind := .home,     baseTaxBps := 0,   taxOverrideBps := none, forSale := true,  template := true },
  { zoneId := 4, labelId := 4, kind := .civic,    baseTaxBps := 0,   taxOverrideBps := none, forSale := false, template := true },
  { zoneId := 5, labelId := 5, kind := .civic,    baseTaxBps := 0,   taxOverrideBps := none, forSale := false, template := true }
]

inductive ZoneErr where
  | unknownZone
  | zoneExists
  | zoneOccupied
  | lastZone
  | invalidTaxModifier
  deriving DecidableEq, Repr

inductive ZoneOpResult where
  | ok (next : GridState) (auditEmitted : Bool)
  | err (code : ZoneErr)
  deriving DecidableEq, Repr

/-- Exact mirror of `ZoneRegistry.addZone`. -/
def addZone (gs : GridState) (zid labelId : Nat) (k : ZoneKind) (taxBps : Nat) : ZoneOpResult :=
  if taxBps > 10000 then
    .err .invalidTaxModifier
  else if hasZone gs zid then
    .err .zoneExists
  else
    let newZ : Zone := {
      zoneId := zid
      labelId := labelId
      kind := k
      baseTaxBps := taxBps
      taxOverrideBps := none
      forSale := forSaleOfKind k
      template := decide (zid < 6)
    }
    .ok { gs with zones := newZ :: gs.zones } true

/-- Exact mirror of `ZoneRegistry.relabelZone`. -/
def relabelZone (gs : GridState) (zid newLabelId : Nat) : ZoneOpResult :=
  if !hasZone gs zid then
    .err .unknownZone
  else
    let updated := gs.zones.map (fun z => if z.zoneId == zid then { z with labelId := newLabelId } else z)
    .ok { gs with zones := updated } true

/-- Exact mirror of `ZoneRegistry.removeZone`. -/
def removeZone (gs : GridState) (zid : Nat) : ZoneOpResult :=
  match gs.zones.find? (fun z => z.zoneId == zid) with
  | none => .err .unknownZone
  | some z =>
      if gs.zones.length ≤ 1 then
        .err .lastZone
      else if zid ∈ gs.occupiedZones then
        .err .zoneOccupied
      else if z.kind == .home && homeZoneCount gs.zones ≤ 1 && gs.residentCount > 0 then
        .err .zoneOccupied
      else
        .ok { gs with zones := gs.zones.filter (fun x => x.zoneId != zid) } true

/-- Exact mirror of `ZoneRegistry.amendZone`. -/
def amendZone (gs : GridState) (zid newTaxBps : Nat) : ZoneOpResult :=
  if !hasZone gs zid then
    .err .unknownZone
  else
    let updated := gs.zones.map (fun z => if z.zoneId == zid then { z with taxOverrideBps := some newTaxBps } else z)
    .ok { gs with zones := updated } true

/-- Multi-grid map update helper for Grid isolation (P-ZONE-01). -/
def updateGrid (world : Nat → GridState) (targetGrid : Nat) (nextState : GridState) (g : Nat) : GridState :=
  if g == targetGrid then nextState else world g

/-- P-ZONE-01a: Six-zone template has 6 zones, all template=true, and for_sale = (kind != civic). -/
theorem template_baseline_valid :
    templateZones.length = 6 ∧
    ∀ z ∈ templateZones, z.template = true ∧ z.forSale = forSaleOfKind z.kind := by
  decide

/-- P-ZONE-01b: Updating one Grid leaves every other Grid unchanged. -/
theorem grid_isolation (world : Nat → GridState) (g1 g2 : Nat) (next : GridState)
    (hNe : g2 ≠ g1) :
    updateGrid world g1 next g2 = world g2 := by
  unfold updateGrid
  have hBeq : (g2 == g1) = false := beq_false_of_ne hNe
  simp [hBeq]

/-- P-ZONE-02a: addZone rejects invalid tax (> 10000) or already-active zoneId. -/
theorem add_zone_rejects_invalid_tax (gs : GridState) (zid lbl : Nat) (k : ZoneKind) (tax : Nat)
    (hBad : tax > 10000) :
    addZone gs zid lbl k tax = .err .invalidTaxModifier := by
  unfold addZone
  simp [hBad]

/-- P-ZONE-02b: addZone rejects already-active zoneId when tax is valid. -/
theorem add_zone_rejects_duplicate (gs : GridState) (zid lbl : Nat) (k : ZoneKind) (tax : Nat)
    (hTax : tax ≤ 10000) (hHas : hasZone gs zid = true) :
    addZone gs zid lbl k tax = .err .zoneExists := by
  unfold addZone
  have hNotGt : ¬ (tax > 10000) := by omega
  simp [hNotGt, hHas]

/-- P-ZONE-02c: Accepted addZone sets forSale = (kind != civic) and emits audit. -/
theorem add_zone_sets_for_sale_by_kind (gs : GridState) (zid lbl : Nat) (k : ZoneKind) (tax : Nat)
    (gs' : GridState) (aud : Bool)
    (hOk : addZone gs zid lbl k tax = .ok gs' aud) :
    aud = true ∧
    ∃ z ∈ gs'.zones, z.zoneId = zid ∧ z.kind = k ∧ z.forSale = forSaleOfKind k := by
  unfold addZone at hOk
  by_cases hGt : tax > 10000
  · simp [hGt] at hOk
  · by_cases hHas : hasZone gs zid = true
    · simp [hGt, hHas] at hOk
    · simp [hGt, hHas] at hOk
      rcases hOk with ⟨rfl, rfl⟩
      refine ⟨rfl, ?_⟩
      exact ⟨_, List.mem_cons_self _ _, rfl, rfl, rfl⟩

/-- P-ZONE-03: relabelZone preserves zone count, zoneId, kind, forSale, and baseTaxBps. -/
theorem relabel_preserves_rules (gs : GridState) (zid newLbl : Nat) (gs' : GridState) (aud : Bool)
    (hOk : relabelZone gs zid newLbl = .ok gs' aud) :
    aud = true ∧
    gs'.zones.length = gs.zones.length ∧
    gs'.zones.map (fun z => (z.zoneId, z.kind, z.forSale, z.baseTaxBps)) =
      gs.zones.map (fun z => (z.zoneId, z.kind, z.forSale, z.baseTaxBps)) := by
  unfold relabelZone at hOk
  by_cases hHas : hasZone gs zid = true
  · simp [hHas] at hOk
    rcases hOk with ⟨rfl, rfl⟩
    refine ⟨rfl, by simp, ?_⟩
    simp only [List.map_map]
    congr 1
    funext z
    by_cases hEq : z.zoneId = zid <;> simp [hEq]
  · simp [hHas] at hOk

/-- P-ZONE-04a: removeZone refuses when only 1 zone remains (last_zone). -/
theorem remove_zone_blocks_last_zone (gs : GridState) (zid : Nat) (z : Zone)
    (hFind : gs.zones.find? (fun x => x.zoneId == zid) = some z)
    (hLast : gs.zones.length ≤ 1) :
    removeZone gs zid = .err .lastZone := by
  unfold removeZone
  simp [hFind, hLast]

/-- P-ZONE-04b: removeZone refuses when zone has occupied parcels (zone_occupied). -/
theorem remove_zone_blocks_occupied_parcels (gs : GridState) (zid : Nat) (z : Zone)
    (hFind : gs.zones.find? (fun x => x.zoneId == zid) = some z)
    (hGt1 : gs.zones.length > 1)
    (hOcc : zid ∈ gs.occupiedZones) :
    removeZone gs zid = .err .zoneOccupied := by
  unfold removeZone
  have hNotLe : ¬ (gs.zones.length ≤ 1) := by omega
  simp [hFind, hNotLe, hOcc]

/-- P-ZONE-04c: removeZone refuses removing the last home zone while residents exist. -/
theorem remove_zone_blocks_last_home_with_residents (gs : GridState) (zid : Nat) (z : Zone)
    (hFind : gs.zones.find? (fun x => x.zoneId == zid) = some z)
    (hGt1 : gs.zones.length > 1)
    (hNotOcc : zid ∉ gs.occupiedZones)
    (hHome : z.kind = .home)
    (hLastHome : homeZoneCount gs.zones ≤ 1)
    (hRes : gs.residentCount > 0) :
    removeZone gs zid = .err .zoneOccupied := by
  unfold removeZone
  have hNotLe : ¬ (gs.zones.length ≤ 1) := by omega
  simp [hFind, hNotLe, hNotOcc, hHome, hLastHome, hRes]

/-- P-ZONE-05: amendZone rejects unknown zones and sets effectiveTaxBps to the amended override for active zones. -/
theorem amend_zone_sets_effective_tax (gs : GridState) (zid newTax : Nat) (gs' : GridState) (aud : Bool)
    (hOk : amendZone gs zid newTax = .ok gs' aud) :
    aud = true ∧
    ∀ z ∈ gs'.zones, z.zoneId = zid → effectiveTaxBps z = newTax := by
  unfold amendZone at hOk
  by_cases hHas : hasZone gs zid = true
  · simp [hHas] at hOk
    rcases hOk with ⟨rfl, rfl⟩
    refine ⟨rfl, ?_⟩
    intro z hMem hId
    simp only [List.mem_map] at hMem
    rcases hMem with ⟨z0, _, rfl⟩
    by_cases hEq : z0.zoneId = zid
    · simp [hEq, effectiveTaxBps]
    · simp [hEq] at hId
  · simp [hHas] at hOk

#print axioms template_baseline_valid
#print axioms grid_isolation
#print axioms add_zone_rejects_invalid_tax
#print axioms add_zone_rejects_duplicate
#print axioms add_zone_sets_for_sale_by_kind
#print axioms relabel_preserves_rules
#print axioms remove_zone_blocks_last_zone
#print axioms remove_zone_blocks_occupied_parcels
#print axioms remove_zone_blocks_last_home_with_residents
#print axioms amend_zone_sets_effective_tax

end ZoneRegistry
