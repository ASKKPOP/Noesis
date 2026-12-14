-------------------- MODULE WaveJ1GridCourtZoneParcel --------------------
(*
 * Wave-J1 — Grid court, zone and parcel bounds (Class A).
 *
 * Models the stateful behaviour of four fixes. Each action is named after the code
 * operation it models, so the stateful property test replays the same actions:
 *
 *   P-COURT-12      CourtStore.decide (appeal overturned) lifts a freeze in the SAME
 *                   transaction, only when no other freeze of the Nous stands. A failed
 *                   write rolls the verdict back; the next CourtService.sweep retries.
 *   P-PARCELBOUND-01 POST interior/extend: area names checked, at most MaxAreas areas and
 *                   MaxObjects objects an area; persisted before memory changes.
 *   P-PARCELBOUND-02 POST build / entry-policy: bounded name and entry list; a failed
 *                   database write leaves memory as the database has it.
 *   P-ZONE-06       ZoneRegistry.removeZone locks the zone's lots, rechecks, and deletes
 *                   only unowned, unbuilt lots; ParcelRegistry.dropZone skips held lots;
 *                   a purchase whose lot is gone rolls the debit back.
 *)
EXTENDS Naturals, FiniteSets

CONSTANTS
    Freezes,        \* freeze sanctions of one Nous in one Grid
    Areas,          \* area names a request may use (all well-formed)
    MaxAreas,       \* INTERIOR_MAX_AREAS (scaled down)
    MaxObjects,     \* INTERIOR_MAX_OBJECTS_PER_AREA (scaled down)
    MaxAllow,       \* ENTRY_ALLOWLIST_MAX (scaled down)
    Lots            \* the lots of the zone being removed

None == "none"
Standing == "standing"
Overturned == "overturned"
Upheld == "upheld"

VARIABLES
    \* P-COURT-12
    sanction,       \* [Freezes -> {none, standing, overturned, upheld}]
    caseSt,         \* [Freezes -> {none, voting, decided}]
    frozen,         \* civic_did_registry.frozen
    \* P-PARCELBOUND-01
    dbInterior,     \* [Areas -> 0..MaxObjects] \cup absent (-1 encoded as 0 + flag)
    dbHas,          \* [Areas -> BOOLEAN]  area present in the database tree
    memInterior,    \* registry memory tree
    memHas,
    \* P-PARCELBOUND-02
    dbBuilt, memBuilt,          \* structure present (DB / memory)
    dbAllow, memAllow,          \* entry-list length (DB / memory)
    \* P-ZONE-06
    lotRow,         \* [Lots -> BOOLEAN]  row exists in civic_parcels
    lotOwned,       \* [Lots -> BOOLEAN]  owner_civic_did set in the database
    memLot,         \* [Lots -> BOOLEAN]  parcel in registry memory
    memOwned,       \* [Lots -> BOOLEAN]  ownerDid set in registry memory
    buying,         \* [Lots -> BOOLEAN]  a purchase between its memory stamp and its commit
    debits,         \* Nat: purchases charged and committed
    ownedLost,      \* BOOLEAN: an owned lot's row was deleted
    zoneActive

vars == <<sanction, caseSt, frozen, dbInterior, dbHas, memInterior, memHas,
          dbBuilt, memBuilt, dbAllow, memAllow,
          lotRow, lotOwned, memLot, memOwned, buying, debits, ownedLost, zoneActive>>

\* A freeze stands while it is executed and not overturned on appeal (upheld still stands).
StandingFreeze(f) == sanction[f] \in {Standing, Upheld}
OtherStanding(f) == \E g \in Freezes : g # f /\ StandingFreeze(g)
AreaCount(has) == Cardinality({a \in Areas : has[a]})

Init ==
    /\ sanction = [f \in Freezes |-> None]
    /\ caseSt = [f \in Freezes |-> None]
    /\ frozen = FALSE
    /\ dbInterior = [a \in Areas |-> 0] /\ dbHas = [a \in Areas |-> FALSE]
    /\ memInterior = [a \in Areas |-> 0] /\ memHas = [a \in Areas |-> FALSE]
    /\ dbBuilt = FALSE /\ memBuilt = FALSE
    /\ dbAllow = 0 /\ memAllow = 0
    /\ lotRow = [l \in Lots |-> TRUE] /\ lotOwned = [l \in Lots |-> FALSE]
    /\ memLot = [l \in Lots |-> TRUE] /\ memOwned = [l \in Lots |-> FALSE]
    /\ buying = [l \in Lots |-> FALSE]
    /\ debits = 0 /\ ownedLost = FALSE /\ zoneActive = TRUE

CourtVars == <<sanction, caseSt, frozen>>
InteriorVars == <<dbInterior, dbHas, memInterior, memHas>>
BuildVars == <<dbBuilt, memBuilt, dbAllow, memAllow>>
ZoneVars == <<lotRow, lotOwned, memLot, memOwned, buying, debits, ownedLost, zoneActive>>

---------------------------------------------------------------------------
\* P-COURT-12 — police route executes a freeze (markFrozen, then recordSanction).
ExecuteFreeze(f) ==
    /\ sanction[f] = None
    /\ sanction' = [sanction EXCEPT ![f] = Standing]
    /\ frozen' = TRUE
    /\ UNCHANGED <<caseSt>> /\ UNCHANGED <<InteriorVars, BuildVars, ZoneVars>>

\* PoliceStore.fileAppeal + CourtService.openAppeal → the appeal jury votes.
OpenAppeal(f) ==
    /\ sanction[f] = Standing /\ caseSt[f] = None
    /\ caseSt' = [caseSt EXCEPT ![f] = "voting"]
    /\ UNCHANGED <<sanction, frozen>> /\ UNCHANGED <<InteriorVars, BuildVars, ZoneVars>>

\* CourtStore.decide commits: claim the case, set the appeal, and (overturned freeze)
\* lift the freeze in the same transaction unless another freeze stands.
DecideOk(f, outcome) ==
    /\ caseSt[f] = "voting"
    /\ caseSt' = [caseSt EXCEPT ![f] = "decided"]
    /\ sanction' = [sanction EXCEPT ![f] = outcome]
    /\ frozen' = IF outcome = Overturned THEN (frozen /\ OtherStanding(f)) ELSE frozen
    /\ UNCHANGED <<InteriorVars, BuildVars, ZoneVars>>

\* CourtStore.decide throws (e.g. the unfreeze write fails): the whole transaction rolls
\* back, the case stays voting, and the next sweep tries again.
DecideFail(f) ==
    /\ caseSt[f] = "voting"
    /\ UNCHANGED vars

---------------------------------------------------------------------------
\* P-PARCELBOUND-01 — POST interior/extend {area, kind}: previewInterior → persistInterior
\* → applyInterior. `fail` = the database write throws.
NextHas(has, a) == [has EXCEPT ![a] = TRUE]
NextObj(obj, a) == [obj EXCEPT ![a] = obj[a] + 1]
Fits(has, obj, a) ==
    /\ (has[a] \/ AreaCount(has) < MaxAreas)
    /\ obj[a] < MaxObjects

ExtendInterior(a, fail) ==
    /\ IF ~Fits(memHas, memInterior, a) \/ fail
         THEN UNCHANGED InteriorVars                   \* 409 interior_full / 500, nothing changes
         ELSE /\ dbHas' = NextHas(memHas, a) /\ dbInterior' = NextObj(memInterior, a)
              /\ memHas' = dbHas' /\ memInterior' = dbInterior'
    /\ UNCHANGED <<CourtVars, BuildVars, ZoneVars>>

\* P-PARCELBOUND-02 — POST build: a name that fails normalizeStructureName is a 400; a
\* failed persistBuild is followed by revertBuild.
Build(nameOk, fail) ==
    /\ ~memBuilt
    /\ IF ~nameOk THEN UNCHANGED <<dbBuilt, memBuilt>>
       ELSE IF fail THEN UNCHANGED <<dbBuilt, memBuilt>>     \* build() then revertBuild()
       ELSE /\ dbBuilt' = TRUE /\ memBuilt' = TRUE
    /\ UNCHANGED <<dbAllow, memAllow>> /\ UNCHANGED <<CourtVars, InteriorVars, ZoneVars>>

\* POST entry-policy with a list of n DIDs: n > MaxAllow is a 400; a failed
\* persistEntryPolicy is followed by restoreEntryPolicy.
SetEntryPolicy(n, fail) ==
    /\ memBuilt
    /\ IF n > MaxAllow \/ fail THEN UNCHANGED <<dbAllow, memAllow>>
       ELSE /\ dbAllow' = n /\ memAllow' = n
    /\ UNCHANGED <<dbBuilt, memBuilt>> /\ UNCHANGED <<CourtVars, InteriorVars, ZoneVars>>

\* POST invite: admitToAllowlist adds one DID unless the list is full (409 allowlist_full).
Invite ==
    /\ memBuilt
    /\ IF memAllow >= MaxAllow THEN UNCHANGED <<dbAllow, memAllow>>
       ELSE /\ memAllow' = memAllow + 1 /\ dbAllow' = dbAllow + 1
    /\ UNCHANGED <<dbBuilt, memBuilt>> /\ UNCHANGED <<CourtVars, InteriorVars, ZoneVars>>

---------------------------------------------------------------------------
\* P-ZONE-06 — POST purchase, step 2: ParcelRegistry.purchase stamps the owner in memory.
PurchaseBegin(l) ==
    /\ zoneActive /\ memLot[l] /\ ~memOwned[l] /\ ~buying[l]
    /\ memOwned' = [memOwned EXCEPT ![l] = TRUE]
    /\ buying' = [buying EXCEPT ![l] = TRUE]
    /\ UNCHANGED <<lotRow, lotOwned, memLot, debits, ownedLost, zoneActive>>
    /\ UNCHANGED <<CourtVars, InteriorVars, BuildVars>>

\* Steps 3+4: one transaction — debit, credit, persistPurchase (UPDATE ... WHERE owner IS NULL,
\* affectedRows must be 1). The row lock serialises it with removeZone's FOR UPDATE.
PurchaseCommit(l) ==
    /\ buying[l]
    /\ buying' = [buying EXCEPT ![l] = FALSE]
    /\ IF lotRow[l] /\ ~lotOwned[l]
         THEN /\ lotOwned' = [lotOwned EXCEPT ![l] = TRUE] /\ debits' = debits + 1
              /\ UNCHANGED memOwned
         ELSE /\ memOwned' = [memOwned EXCEPT ![l] = FALSE]   \* rollback + releaseOwnership
              /\ UNCHANGED <<lotOwned, debits>>
    /\ UNCHANGED <<lotRow, memLot, ownedLost, zoneActive>>
    /\ UNCHANGED <<CourtVars, InteriorVars, BuildVars>>

\* ZoneRegistry.removeZone: one transaction; the locked rows are rechecked, and only
\* unowned lots are deleted. Then the route calls dropZone, which skips held lots.
RemoveZone ==
    /\ zoneActive
    /\ IF \E l \in Lots : lotRow[l] /\ lotOwned[l]
         THEN UNCHANGED <<lotRow, memLot, ownedLost, zoneActive>>          \* 409 zone_occupied
         ELSE /\ lotRow' = [l \in Lots |-> lotRow[l] /\ lotOwned[l]]
              /\ ownedLost' = (ownedLost \/ \E l \in Lots : lotRow[l] /\ lotOwned[l] /\ ~lotRow'[l])
              /\ memLot' = [l \in Lots |-> memLot[l] /\ memOwned[l]]
              /\ zoneActive' = FALSE
    /\ UNCHANGED <<lotOwned, memOwned, buying, debits>>
    /\ UNCHANGED <<CourtVars, InteriorVars, BuildVars>>

---------------------------------------------------------------------------
Next ==
    \/ \E f \in Freezes : ExecuteFreeze(f) \/ OpenAppeal(f) \/ DecideFail(f)
                          \/ \E o \in {Overturned, Upheld} : DecideOk(f, o)
    \/ \E a \in Areas, fail \in BOOLEAN : ExtendInterior(a, fail)
    \/ \E ok \in BOOLEAN, fail \in BOOLEAN : Build(ok, fail)
    \/ \E n \in 0..(MaxAllow + 1), fail \in BOOLEAN : SetEntryPolicy(n, fail)
    \/ Invite
    \/ \E l \in Lots : PurchaseBegin(l) \/ PurchaseCommit(l)
    \/ RemoveZone

\* The court's sweep keeps deciding a voting case until one decide commits.
Fairness == \A f \in Freezes : SF_vars(\E o \in {Overturned, Upheld} : DecideOk(f, o))

Spec == Init /\ [][Next]_vars /\ Fairness

---------------------------------------------------------------------------
TypeOK ==
    /\ sanction \in [Freezes -> {None, Standing, Overturned, Upheld}]
    /\ caseSt \in [Freezes -> {None, "voting", "decided"}]
    /\ frozen \in BOOLEAN
    /\ dbInterior \in [Areas -> 0..MaxObjects] /\ memInterior \in [Areas -> 0..MaxObjects]
    /\ dbHas \in [Areas -> BOOLEAN] /\ memHas \in [Areas -> BOOLEAN]
    /\ dbBuilt \in BOOLEAN /\ memBuilt \in BOOLEAN
    /\ dbAllow \in 0..MaxAllow /\ memAllow \in 0..MaxAllow
    /\ lotRow \in [Lots -> BOOLEAN] /\ lotOwned \in [Lots -> BOOLEAN]
    /\ memLot \in [Lots -> BOOLEAN] /\ memOwned \in [Lots -> BOOLEAN] /\ buying \in [Lots -> BOOLEAN]
    /\ debits \in Nat /\ ownedLost \in BOOLEAN /\ zoneActive \in BOOLEAN

\* P-COURT-12: the Nous is frozen exactly while one of its freezes stands.
InvCourt12 == frozen = (\E f \in Freezes : StandingFreeze(f))

\* P-PARCELBOUND-01: the interior is bounded and memory equals the database.
InvParcelBound01 ==
    /\ AreaCount(memHas) <= MaxAreas
    /\ \A a \in Areas : memInterior[a] <= MaxObjects
    /\ memHas = dbHas /\ memInterior = dbInterior

\* P-PARCELBOUND-02: memory never holds a structure or an entry list the database does not,
\* and the entry list is bounded.
InvParcelBound02 == memBuilt = dbBuilt /\ memAllow = dbAllow /\ memAllow <= MaxAllow

\* P-ZONE-06: an owned lot is never deleted, every charged purchase holds its lot, and
\* memory keeps every lot that is owned.
InvZone06 ==
    /\ ~ownedLost
    /\ debits = Cardinality({l \in Lots : lotOwned[l]})
    /\ \A l \in Lots : lotOwned[l] => (lotRow[l] /\ memLot[l] /\ memOwned[l])

\* P-COURT-12 liveness: a voting appeal is eventually decided (a failed decide is retried).
AppealDecided == \A f \in Freezes : (caseSt[f] = "voting") ~> (caseSt[f] = "decided")
=============================================================================
