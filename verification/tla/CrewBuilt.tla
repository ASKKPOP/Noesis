----------------------------- MODULE CrewBuilt -----------------------------
(***************************************************************************)
(* Model of the parcel registry recording the Grid Builder Crew's rooms    *)
(* (D-V3-46, operator 2026-11-29, "Registry = crew rooms").                *)
(*                                                                         *)
(*   grid/src/civic/founding-law.ts   crewBuiltStructureOf,                *)
(*                                    foundingStructureOf                  *)
(*   grid/src/civic/parcel-store.ts   seedGenesisCore, hydrate,            *)
(*                                    reconcileCrewBuilt, persistReclaim   *)
(*   grid/src/civic/parcel-registry.ts  purchase, build, reclaimToTreasury *)
(*   grid/src/main.ts                 boot: seed, hydrate, reconcile       *)
(*                                                                         *)
(*   Init        the Grid is either seeded fresh by the founding plan      *)
(*               (crew rooms built) or was seeded by the old plan (no      *)
(*               rooms), with any parcels already bought and built on.     *)
(*   Boot        a (re)start: seeding inserts nothing on a seeded Grid,    *)
(*               hydrate reloads the database, then Reconcile.             *)
(*   Reconcile   every crew-built parcel with no structure AND no owner    *)
(*               gets its founding structure.                              *)
(*   Buy(p, n)   Nous n buys unowned purchasable parcel p.                 *)
(*   Build(p)    p's owner builds; only where p has no structure.          *)
(*   Reclaim(p)  p goes back to the Polis (upkeep default or a gift): an   *)
(*               owner's building is razed, a crew room returns as built.  *)
(*                                                                         *)
(* The database is the state: the store writes it first and a restart     *)
(* reloads it, so memory and database are not modelled apart (the property *)
(* test checks memory = database after every step).                        *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets

CONSTANTS Parcels, Crew, Purchasable, Nous, None

ASSUME Crew \subseteq Parcels /\ Purchasable \subseteq Parcels /\ None \notin Nous

Structures == {"none", "founding", "owner"}

VARIABLES
    owner,       \* owner[p]      = the Nous that owns p, or None
    structure,   \* structure[p]  = no structure, the crew's founding room, or one its owner built
    booted,      \* the Grid has started at least once (nothing is served before)
    reconciled,  \* a reconcile has run
    exempt       \* crew parcels a reconcile left alone: owned, with no structure

vars == <<owner, structure, booted, reconciled, exempt>>

TypeOK ==
    /\ owner \in [Parcels -> Nous \cup {None}]
    /\ structure \in [Parcels -> Structures]
    /\ booted \in BOOLEAN /\ reconciled \in BOOLEAN
    /\ exempt \subseteq Crew

\* What reconcileCrewBuilt makes of a structure map (owner unchanged).
ReconcileOf(st, ow) == [p \in Parcels |->
    IF p \in Crew /\ st[p] = "none" /\ ow[p] = None THEN "founding" ELSE st[p]]

FreshSeed == [p \in Parcels |-> IF p \in Crew THEN "founding" ELSE "none"]

Init ==
    /\ booted = FALSE /\ reconciled = FALSE /\ exempt = {}
    /\ \/ /\ owner = [p \in Parcels |-> None]          \* a fresh Grid: the founding plan
          /\ structure = FreshSeed
       \/ /\ owner \in [Parcels -> Nous \cup {None}]   \* a Grid seeded by the old plan
          /\ \A p \in Parcels \ Purchasable : owner[p] = None
          /\ structure \in [Parcels -> {"none", "owner"}]
          /\ \A p \in Parcels : structure[p] = "owner" => owner[p] # None

Reconcile ==
    /\ structure' = ReconcileOf(structure, owner)
    /\ exempt' = exempt \cup {p \in Crew : owner[p] # None /\ structure[p] = "none"}
    /\ reconciled' = TRUE
    /\ UNCHANGED <<owner, booted>>

Boot ==
    /\ booted' = TRUE
    /\ structure' = ReconcileOf(structure, owner)
    /\ exempt' = exempt \cup {p \in Crew : owner[p] # None /\ structure[p] = "none"}
    /\ reconciled' = TRUE
    /\ UNCHANGED owner

Buy(p, n) ==
    /\ booted
    /\ p \in Purchasable /\ owner[p] = None
    /\ owner' = [owner EXCEPT ![p] = n]
    /\ UNCHANGED <<structure, booted, reconciled, exempt>>

Build(p) ==
    /\ booted
    /\ owner[p] # None /\ structure[p] = "none"
    /\ structure' = [structure EXCEPT ![p] = "owner"]
    /\ UNCHANGED <<owner, booted, reconciled, exempt>>

Reclaim(p) ==
    /\ booted
    /\ owner[p] # None
    /\ owner' = [owner EXCEPT ![p] = None]
    /\ structure' = [structure EXCEPT ![p] = IF p \in Crew THEN "founding" ELSE "none"]
    /\ exempt' = exempt \ {p}
    /\ UNCHANGED <<booted, reconciled>>

Next ==
    \/ Boot
    \/ booted /\ Reconcile
    \/ \E p \in Parcels, n \in Nous : Buy(p, n)
    \/ \E p \in Parcels : Build(p) \/ Reclaim(p)

Spec == Init /\ [][Next]_vars

CanBuild(p) == owner[p] # None /\ structure[p] = "none"

\* P-CREWBUILT-01: after a reconcile, every crew-built parcel has a structure, unless the reconcile
\* found it owned with no structure (it was owned before reconcile; it is left alone).
CrewRoomsBuilt == reconciled => \A p \in Crew : structure[p] # "none" \/ p \in exempt

\* The founding room is only ever on a crew-built parcel.
FoundingOnlyOnCrew == \A p \in Parcels : structure[p] = "founding" => p \in Crew

\* P-CREWBUILT-02: an owner can build only where there is no structure; once reconciled, among the
\* crew-built parcels that is only one the reconcile had to leave alone — otherwise it is land with
\* no crew room (land a Polis opened later; Wing D too until 2026-12-07).
OnlyEmptyLandBuildable == reconciled => \A p \in Parcels : CanBuild(p) => p \notin Crew \/ p \in exempt

\* P-CREWBUILT-03: reconcile ∘ reconcile = reconcile.
ReconcileIdempotent == ReconcileOf(ReconcileOf(structure, owner), owner) = ReconcileOf(structure, owner)

\* P-CREWBUILT-03: a reconcile (alone or at boot) never changes an owner, an owned parcel's
\* structure, or an existing structure.
ReconcileTouchesOnlyEmptyUnowned ==
    [][(Reconcile \/ Boot) =>
        /\ owner' = owner
        /\ \A p \in Parcels : (owner[p] # None \/ structure[p] # "none") => structure'[p] = structure[p]]_vars

=============================================================================
