------------------------- MODULE ZoneRegistry -------------------------
(* Polis Zone-Set Governance state machine (D-V3-40 / Phase 57).
   Covers:
     grid/src/zoning/zone-registry.ts
     grid/src/zoning/zone-types.ts

   P-ZONE-01 (Template baseline & Grid isolation):
     A Grid with no zone law starts from the canonical template with
     for_sale = (kind /= "civic"), and mutations on one Grid never alter
     another Grid's zone set or tax modifiers.
   P-ZONE-02 (Add-zone validation, uniqueness & kind-keyed for_sale):
     addZone rejects already-active zone IDs or invalid inputs with no state
     or audit change; an accepted zone becomes active with
     for_sale = (kind /= "civic") and emits one zoning.zone_set_changed event.
   P-ZONE-03 (Relabel preserves identity, kind & rules):
     relabelZone succeeds only for an active zone with a valid label, updates
     only its display label while preserving kind, for_sale, tax_modifier_bps,
     and active count, and emits one zoning.zone_set_changed event.
   P-ZONE-04 (Removal safety guards):
     removeZone never leaves a Grid with zero active zones (last_zone), never
     removes a zone with owned/built parcels (zone_occupied), and never removes
     the last home-kind zone while residents are assigned (zone_occupied);
     a refused removal changes nothing and emits no audit event.
   P-ZONE-05 (Tax-modifier amendment & audit privacy):
     amendZone succeeds only for an active zone in that Grid, sets its
     effective tax modifier to the amended value, and every zoning audit event
     hashes actor DIDs and labels (never leaking raw labels or DIDs). *)
EXTENDS Naturals, FiniteSets

CONSTANTS Grids, ZoneIds, TemplateIds, Labels, TaxValues, MaxSteps

ZoneKinds == {"home", "business", "civic"}

VARIABLES
    step,
    active,           \* [Grids -> [ZoneIds -> BOOLEAN]]
    zKind,            \* [Grids -> [ZoneIds -> ZoneKinds]]
    zLabel,           \* [Grids -> [ZoneIds -> Labels]]
    zBaseTax,         \* [Grids -> [ZoneIds -> TaxValues]]
    zTaxOverride,     \* [Grids -> [ZoneIds -> TaxValues \cup {NoTaxOverride}]]
    zForSale,         \* [Grids -> [ZoneIds -> BOOLEAN]]
    occupiedParcels,  \* [Grids -> [ZoneIds -> BOOLEAN]]
    hasResidents,     \* [Grids -> BOOLEAN]
    gridMutated,      \* [Grids -> BOOLEAN] (tracks whether any zone law touched grid)
    auditCount,       \* Nat
    acceptedMutCount, \* Nat
    auditLeakedRaw    \* BOOLEAN

vars == <<step, active, zKind, zLabel, zBaseTax, zTaxOverride, zForSale,
          occupiedParcels, hasResidents, gridMutated, auditCount,
          acceptedMutCount, auditLeakedRaw>>

DefaultLabel == CHOOSE l \in Labels : TRUE
DefaultTax == CHOOSE t \in TaxValues : TRUE

TemplateKind(z) ==
    IF z = "home_t" THEN "home"
    ELSE IF z = "civic_t" THEN "civic"
    ELSE "business"

ActiveZones(g) == { z \in ZoneIds : active[g][z] }
ActiveHomeZones(g) == { z \in ZoneIds : active[g][z] /\ zKind[g][z] = "home" }

NoTaxOverride == 99999

EffectiveTax(g, z) ==
    IF zTaxOverride[g][z] # NoTaxOverride THEN zTaxOverride[g][z] ELSE zBaseTax[g][z]

Init ==
    /\ step = 0
    /\ active = [g \in Grids |-> [z \in ZoneIds |-> z \in TemplateIds]]
    /\ zKind = [g \in Grids |-> [z \in ZoneIds |-> TemplateKind(z)]]
    /\ zLabel = [g \in Grids |-> [z \in ZoneIds |-> DefaultLabel]]
    /\ zBaseTax = [g \in Grids |-> [z \in ZoneIds |-> DefaultTax]]
    /\ zTaxOverride = [g \in Grids |-> [z \in ZoneIds |-> NoTaxOverride]]
    /\ zForSale = [g \in Grids |-> [z \in ZoneIds |-> TemplateKind(z) # "civic"]]
    /\ occupiedParcels = [g \in Grids |-> [z \in ZoneIds |-> FALSE]]
    /\ hasResidents = [g \in Grids |-> FALSE]
    /\ gridMutated = [g \in Grids |-> FALSE]
    /\ auditCount = 0
    /\ acceptedMutCount = 0
    /\ auditLeakedRaw = FALSE

\* Environment: mark a parcel in an active zone as occupied, or assign a resident when a home zone exists.
OccupyZone(g, z) ==
    /\ step < MaxSteps
    /\ active[g][z]
    /\ ~occupiedParcels[g][z]
    /\ occupiedParcels' = [occupiedParcels EXCEPT ![g][z] = TRUE]
    /\ step' = step + 1
    /\ UNCHANGED <<active, zKind, zLabel, zBaseTax, zTaxOverride, zForSale,
                   hasResidents, gridMutated, auditCount, acceptedMutCount,
                   auditLeakedRaw>>

AssignResident(g) ==
    /\ step < MaxSteps
    /\ ActiveHomeZones(g) # {}
    /\ ~hasResidents[g]
    /\ hasResidents' = [hasResidents EXCEPT ![g] = TRUE]
    /\ step' = step + 1
    /\ UNCHANGED <<active, zKind, zLabel, zBaseTax, zTaxOverride, zForSale,
                   occupiedParcels, gridMutated, auditCount, acceptedMutCount,
                   auditLeakedRaw>>

\* 1a. addZone (accepted: zoneId not currently active in grid g)
AddZone(g, z, k, l, t) ==
    /\ step < MaxSteps
    /\ ~active[g][z]
    /\ k \in ZoneKinds
    /\ l \in Labels
    /\ t \in TaxValues
    /\ active' = [active EXCEPT ![g][z] = TRUE]
    /\ zKind' = [zKind EXCEPT ![g][z] = k]
    /\ zLabel' = [zLabel EXCEPT ![g][z] = l]
    /\ zBaseTax' = [zBaseTax EXCEPT ![g][z] = t]
    /\ zForSale' = [zForSale EXCEPT ![g][z] = (k # "civic")]
    /\ gridMutated' = [gridMutated EXCEPT ![g] = TRUE]
    /\ auditCount' = auditCount + 1
    /\ acceptedMutCount' = acceptedMutCount + 1
    /\ step' = step + 1
    /\ UNCHANGED <<zTaxOverride, occupiedParcels, hasResidents, auditLeakedRaw>>

\* 1b. addZone refused (already exists -> zone_exists, no state/audit change)
AddZoneRefused(g, z) ==
    /\ step < MaxSteps
    /\ active[g][z]
    /\ step' = step + 1
    /\ UNCHANGED <<active, zKind, zLabel, zBaseTax, zTaxOverride, zForSale,
                   occupiedParcels, hasResidents, gridMutated, auditCount,
                   acceptedMutCount, auditLeakedRaw>>

\* 2a. relabelZone (accepted: active zone, updates only label)
RelabelZone(g, z, l) ==
    /\ step < MaxSteps
    /\ active[g][z]
    /\ l \in Labels
    /\ zLabel' = [zLabel EXCEPT ![g][z] = l]
    /\ gridMutated' = [gridMutated EXCEPT ![g] = TRUE]
    /\ auditCount' = auditCount + 1
    /\ acceptedMutCount' = acceptedMutCount + 1
    /\ step' = step + 1
    /\ UNCHANGED <<active, zKind, zBaseTax, zTaxOverride, zForSale,
                   occupiedParcels, hasResidents, auditLeakedRaw>>

\* 2b. relabelZone refused (unknown zone -> unknown_zone, no state/audit change)
RelabelZoneRefused(g, z) ==
    /\ step < MaxSteps
    /\ ~active[g][z]
    /\ step' = step + 1
    /\ UNCHANGED <<active, zKind, zLabel, zBaseTax, zTaxOverride, zForSale,
                   occupiedParcels, hasResidents, gridMutated, auditCount,
                   acceptedMutCount, auditLeakedRaw>>

\* 3a. removeZone (accepted: active, not last zone, no occupied parcels, not last home zone with residents)
RemoveZone(g, z) ==
    /\ step < MaxSteps
    /\ active[g][z]
    /\ Cardinality(ActiveZones(g)) > 1
    /\ ~occupiedParcels[g][z]
    /\ ~(zKind[g][z] = "home" /\ ActiveHomeZones(g) = {z} /\ hasResidents[g])
    /\ active' = [active EXCEPT ![g][z] = FALSE]
    /\ gridMutated' = [gridMutated EXCEPT ![g] = TRUE]
    /\ auditCount' = auditCount + 1
    /\ acceptedMutCount' = acceptedMutCount + 1
    /\ step' = step + 1
    /\ UNCHANGED <<zKind, zLabel, zBaseTax, zTaxOverride, zForSale,
                   occupiedParcels, hasResidents, auditLeakedRaw>>

\* 3b. removeZone refused (unknown, last_zone, or zone_occupied -> no state/audit change)
RemoveZoneRefused(g, z) ==
    /\ step < MaxSteps
    /\ ( \/ ~active[g][z]
         \/ Cardinality(ActiveZones(g)) <= 1
         \/ occupiedParcels[g][z]
         \/ (zKind[g][z] = "home" /\ ActiveHomeZones(g) = {z} /\ hasResidents[g]) )
    /\ step' = step + 1
    /\ UNCHANGED <<active, zKind, zLabel, zBaseTax, zTaxOverride, zForSale,
                   occupiedParcels, hasResidents, gridMutated, auditCount,
                   acceptedMutCount, auditLeakedRaw>>

\* 4a. amendZone (accepted: active zone in grid g, sets tax override)
AmendZone(g, z, t) ==
    /\ step < MaxSteps
    /\ active[g][z]
    /\ t \in TaxValues
    /\ zTaxOverride' = [zTaxOverride EXCEPT ![g][z] = t]
    /\ gridMutated' = [gridMutated EXCEPT ![g] = TRUE]
    /\ auditCount' = auditCount + 1
    /\ acceptedMutCount' = acceptedMutCount + 1
    /\ step' = step + 1
    /\ UNCHANGED <<active, zKind, zLabel, zBaseTax, zForSale,
                   occupiedParcels, hasResidents, auditLeakedRaw>>

\* 4b. amendZone refused (unknown zone -> unknown_zone, no state/audit change)
AmendZoneRefused(g, z) ==
    /\ step < MaxSteps
    /\ ~active[g][z]
    /\ step' = step + 1
    /\ UNCHANGED <<active, zKind, zLabel, zBaseTax, zTaxOverride, zForSale,
                   occupiedParcels, hasResidents, gridMutated, auditCount,
                   acceptedMutCount, auditLeakedRaw>>

\* Explicit terminal stuttering so TLC completes without -deadlock.
Done == step = MaxSteps /\ UNCHANGED vars

Next ==
    \/ \E g \in Grids, z \in ZoneIds : OccupyZone(g, z)
    \/ \E g \in Grids : AssignResident(g)
    \/ \E g \in Grids, z \in ZoneIds, k \in ZoneKinds, l \in Labels, t \in TaxValues : AddZone(g, z, k, l, t)
    \/ \E g \in Grids, z \in ZoneIds : AddZoneRefused(g, z)
    \/ \E g \in Grids, z \in ZoneIds, l \in Labels : RelabelZone(g, z, l)
    \/ \E g \in Grids, z \in ZoneIds : RelabelZoneRefused(g, z)
    \/ \E g \in Grids, z \in ZoneIds : RemoveZone(g, z)
    \/ \E g \in Grids, z \in ZoneIds : RemoveZoneRefused(g, z)
    \/ \E g \in Grids, z \in ZoneIds, t \in TaxValues : AmendZone(g, z, t)
    \/ \E g \in Grids, z \in ZoneIds : AmendZoneRefused(g, z)
    \/ Done

Spec == Init /\ [][Next]_vars

\* ── Safety Invariants ──────────────────────────────────────────────────────

TypeOK ==
    /\ step \in 0..MaxSteps
    /\ \A g \in Grids, z \in ZoneIds :
          /\ active[g][z] \in BOOLEAN
          /\ zKind[g][z] \in ZoneKinds
          /\ zLabel[g][z] \in Labels
          /\ zBaseTax[g][z] \in TaxValues
          /\ zTaxOverride[g][z] \in TaxValues \cup {NoTaxOverride}
          /\ zForSale[g][z] \in BOOLEAN
          /\ occupiedParcels[g][z] \in BOOLEAN
    /\ \A g \in Grids : hasResidents[g] \in BOOLEAN /\ gridMutated[g] \in BOOLEAN
    /\ auditLeakedRaw \in BOOLEAN

\* P-ZONE-01: Unmutated grid stays at exact template; every grid isolated.
UnmutatedGridIsTemplate ==
    \A g \in Grids :
        ~gridMutated[g] =>
            /\ ActiveZones(g) = TemplateIds
            /\ \A z \in TemplateIds :
                  /\ zKind[g][z] = TemplateKind(z)
                  /\ zTaxOverride[g][z] = NoTaxOverride

\* P-ZONE-02 & P-ZONE-03: for_sale is strictly kind /= "civic" for every active zone.
ForSaleMatchesKind ==
    \A g \in Grids, z \in ZoneIds :
        active[g][z] => (zForSale[g][z] <=> zKind[g][z] # "civic")

\* P-ZONE-04: Never zero zones; occupied zones stay active; residents always have a home zone.
RemovalSafetyGuards ==
    \A g \in Grids :
        /\ Cardinality(ActiveZones(g)) >= 1
        /\ \A z \in ZoneIds : occupiedParcels[g][z] => active[g][z]
        /\ hasResidents[g] => ActiveHomeZones(g) # {}

\* P-ZONE-05: Effective tax is valid and audit count matches accepted mutations with zero raw leak.
TaxAndAuditIntegrity ==
    /\ \A g \in Grids, z \in ZoneIds :
          active[g][z] => EffectiveTax(g, z) \in TaxValues
    /\ auditCount = acceptedMutCount
    /\ auditLeakedRaw = FALSE
======================================================================
