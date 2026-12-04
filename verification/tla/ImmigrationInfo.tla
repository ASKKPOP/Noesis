--------------------------- MODULE ImmigrationInfo ---------------------------
(* The Immigration Center's open counts (grid/src/api/routes/immigration-info.ts) over the
   lifecycle of what they count: visitor passes issued, revoked and expiring (pass-store.ts,
   pass.ts), residences assigned and Civic-DIDs revoked (residence-store.ts, civic-did-store.ts),
   land bought and zones re-kinded by zone law (parcel-registry.ts). The wall is a read with no
   state of its own, so it is modelled as an operator evaluated in every reachable state, for
   every combination of which stores can be read.

   Each count is the store's query (a filter over the rows, as the code reads them); a ghost
   is kept by the actions themselves (who was let in and not yet revoked or expired; who was
   housed while active and not revoked since). The invariants say the query equals the ghost.

   P-IMMINFO-01: visitors_present = distinct DIDs holding a live visitor pass of this Grid.
   P-IMMINFO-02: residents_housed = distinct active Civic-DIDs holding a residence here
                 (a residence keyed by the Civic-DID or by its existence-DID).
   P-IMMINFO-03: homes counts are land counts over home-kind zones; never more than land.
   P-IMMINFO-04: the wall carries counts only (every people/homes field is a number or Null).
   P-IMMINFO-05: a count that cannot be read is Null, never 0, and its part is named.  *)
EXTENDS Naturals, FiniteSets, TLC

CONSTANTS Dids, PassIds, MaxT, TTL, Civics, Parcels, Zones, Null

ASSUME Civics \subseteq Nat

VARIABLES
    now,                                       \* the border's clock
    pUsed, pDid, pHere, pVisitor, pExp, pRev,  \* immigration_passes rows
    ghostLive,                                 \* ghost: DID -> its passes let in here as visitor, not revoked, not expired
    status, housed,                            \* civic_did_registry status; residence_assignments keys
    ghostHoused,                               \* ghost: Civic-DIDs housed while active, not revoked since
    owner, kindOf                              \* parcel owned?; zone -> kind

vars == <<now, pUsed, pDid, pHere, pVisitor, pExp, pRev, ghostLive, status, housed, ghostHoused, owner, kindOf>>

ExOf(c) == c + 100                 \* a Civic-DID's existence-DID (distinct from every Civic-DID)
Stray == 999                       \* a residence key no Civic-DID has
Keys == Civics \cup {ExOf(c) : c \in Civics} \cup {Stray}
Kinds == {"home", "business", "civic"}
ZoneOf(p) == IF p = 1 THEN 1 ELSE 2   \* fixed layout: parcel 1 in zone 1, the rest in zone 2
Parts == {"visitors", "residents", "homes"}

TypeOK ==
    /\ now \in 0..MaxT
    /\ pUsed \subseteq PassIds
    /\ pDid \in [PassIds -> Dids] /\ pHere \in [PassIds -> BOOLEAN] /\ pVisitor \in [PassIds -> BOOLEAN]
    /\ pExp \in [PassIds -> 0..(MaxT + TTL)] /\ pRev \in [PassIds -> BOOLEAN]
    /\ ghostLive \in [Dids -> SUBSET PassIds]
    /\ status \in [Civics -> {"active", "revoked"}]
    /\ housed \subseteq Keys
    /\ ghostHoused \subseteq Civics
    /\ owner \in [Parcels -> BOOLEAN]
    /\ kindOf \in [Zones -> Kinds]

Init ==
    /\ now = 0
    /\ pUsed = {} /\ pDid = [p \in PassIds |-> CHOOSE d \in Dids : TRUE]
    /\ pHere = [p \in PassIds |-> FALSE] /\ pVisitor = [p \in PassIds |-> FALSE]
    /\ pExp = [p \in PassIds |-> 0] /\ pRev = [p \in PassIds |-> FALSE]
    /\ ghostLive = [d \in Dids |-> {}]
    /\ status = [c \in Civics |-> "active"] /\ housed = {} /\ ghostHoused = {}
    /\ owner = [p \in Parcels |-> FALSE] /\ kindOf \in [Zones -> Kinds]

CivicVars == <<status, housed, ghostHoused>>
LandVars == <<owner, kindOf>>
PassVars == <<pUsed, pDid, pHere, pVisitor, pExp, pRev, ghostLive>>

\* PassService.issuePass: a fresh pass id, live until now + TTL; here or in another Grid, visitor or citizen basis.
IssuePass(p, d, here, visitor) ==
    /\ p \notin pUsed
    /\ pUsed' = pUsed \cup {p}
    /\ pDid' = [pDid EXCEPT ![p] = d] /\ pHere' = [pHere EXCEPT ![p] = here]
    /\ pVisitor' = [pVisitor EXCEPT ![p] = visitor] /\ pExp' = [pExp EXCEPT ![p] = now + TTL]
    /\ pRev' = pRev
    /\ ghostLive' = IF here /\ visitor THEN [ghostLive EXCEPT ![d] = @ \cup {p}] ELSE ghostLive
    /\ UNCHANGED <<now>> /\ UNCHANGED CivicVars /\ UNCHANGED LandVars

\* PassService.revokePass / revokeVisitorPasses: an issued, unrevoked pass is revoked.
RevokePass(p) ==
    /\ p \in pUsed /\ ~pRev[p]
    /\ pRev' = [pRev EXCEPT ![p] = TRUE]
    /\ ghostLive' = [d \in Dids |-> ghostLive[d] \ {p}]
    /\ UNCHANGED <<now, pUsed, pDid, pHere, pVisitor, pExp>> /\ UNCHANGED CivicVars /\ UNCHANGED LandVars

\* The clock moves on; a pass whose expiry is not after the new time is no longer live.
ClockTick ==
    /\ now < MaxT
    /\ now' = now + 1
    /\ ghostLive' = [d \in Dids |-> {p \in ghostLive[d] : pExp[p] > now + 1}]
    /\ UNCHANGED <<pUsed, pDid, pHere, pVisitor, pExp, pRev>> /\ UNCHANGED CivicVars /\ UNCHANGED LandVars

\* ResidenceStore.assignResidence: a residence keyed by a Civic-DID, an existence-DID, or a stray DID.
AssignResidence(k) ==
    /\ housed' = housed \cup {k}
    /\ ghostHoused' = ghostHoused \cup {c \in Civics : (k = c \/ k = ExOf(c)) /\ status[c] = "active"}
    /\ UNCHANGED status /\ UNCHANGED <<now>> /\ UNCHANGED PassVars /\ UNCHANGED LandVars

\* CivicDidStore.markRevoked: only an active Civic-DID is revoked; revocation is final.
MarkRevoked(c) ==
    /\ status[c] = "active"
    /\ status' = [status EXCEPT ![c] = "revoked"]
    /\ ghostHoused' = ghostHoused \ {c}
    /\ UNCHANGED housed /\ UNCHANGED <<now>> /\ UNCHANGED PassVars /\ UNCHANGED LandVars

\* ParcelRegistry.purchase: unowned land becomes owned.
BuyParcel(p) ==
    /\ ~owner[p]
    /\ owner' = [owner EXCEPT ![p] = TRUE]
    /\ UNCHANGED kindOf /\ UNCHANGED <<now>> /\ UNCHANGED PassVars /\ UNCHANGED CivicVars

\* Zone law (D-V3-40): a zone's kind changes.
ZoneLaw(z, k) ==
    /\ kindOf[z] # k
    /\ kindOf' = [kindOf EXCEPT ![z] = k]
    /\ UNCHANGED owner /\ UNCHANGED <<now>> /\ UNCHANGED PassVars /\ UNCHANGED CivicVars

Next ==
    \/ \E p \in PassIds, d \in Dids, h \in BOOLEAN, v \in BOOLEAN : IssuePass(p, d, h, v)
    \/ \E p \in PassIds : RevokePass(p)
    \/ ClockTick
    \/ \E k \in Keys : AssignResidence(k)
    \/ \E c \in Civics : MarkRevoked(c)
    \/ \E p \in Parcels : BuyParcel(p)
    \/ \E z \in Zones, k \in Kinds : ZoneLaw(z, k)

Spec == Init /\ [][Next]_vars

Symmetry == Permutations(Dids) \cup Permutations(PassIds)

\* ---- the store queries, as the code reads them ----
IsLive(p) == ~pRev[p] /\ pExp[p] > now
VisitorsQuery == Cardinality({d \in Dids : \E p \in pUsed : pDid[p] = d /\ pHere[p] /\ pVisitor[p] /\ IsLive(p)})
ResidentsQuery == Cardinality({c \in Civics : status[c] = "active" /\ (c \in housed \/ ExOf(c) \in housed)})
HomeParcels == {p \in Parcels : kindOf[ZoneOf(p)] = "home"}
Homes == [parcels |-> Cardinality(HomeParcels),
          owned |-> Cardinality({p \in HomeParcels : owner[p]}),
          for_sale |-> Cardinality({p \in HomeParcels : ~owner[p]})]
Land == [parcels |-> Cardinality(Parcels),
         owned |-> Cardinality({p \in Parcels : owner[p]}),
         for_sale |-> Cardinality({p \in Parcels : ~owner[p]})]

\* ---- the wall, read with these stores up (TRUE) or down (FALSE) ----
Wall(passUp, dbUp, landUp) ==
    [visitors |-> IF passUp THEN VisitorsQuery ELSE Null,
     residents |-> IF dbUp THEN ResidentsQuery ELSE Null,
     homes |-> IF landUp THEN Homes ELSE [parcels |-> 0, owned |-> 0, for_sale |-> 0],
     unavailable |-> {x \in Parts : (x = "visitors" /\ ~passUp) \/ (x = "residents" /\ ~dbUp) \/ (x = "homes" /\ ~landUp)}]

\* P-IMMINFO-01
VisitorsExact == VisitorsQuery = Cardinality({d \in Dids : ghostLive[d] # {}})
\* P-IMMINFO-02
ResidentsExact == ResidentsQuery = Cardinality(ghostHoused)
\* P-IMMINFO-03
HomesWithinLand ==
    /\ Homes.parcels <= Land.parcels /\ Homes.owned <= Land.owned /\ Homes.for_sale <= Land.for_sale
    /\ Homes.owned + Homes.for_sale = Homes.parcels
    /\ (\A z \in Zones : kindOf[z] = "home") => Homes = Land
    /\ (\A z \in Zones : kindOf[z] # "home") => Homes.parcels = 0
\* P-IMMINFO-04: every field of the wall is a count, Null, or a part name; nothing else.
CountsOnly == \A u \in BOOLEAN, v \in BOOLEAN, w \in BOOLEAN :
    LET W == Wall(u, v, w) IN
    /\ W.visitors \in Nat \cup {Null} /\ W.residents \in Nat \cup {Null}
    /\ W.homes \in [{"parcels", "owned", "for_sale"} -> Nat]
    /\ W.unavailable \subseteq Parts
\* P-IMMINFO-05: Null exactly when unreadable, and then named; a readable count is never named.
NullIffNamed == \A u \in BOOLEAN, v \in BOOLEAN, w \in BOOLEAN :
    LET W == Wall(u, v, w) IN
    /\ (W.visitors = Null) <=> ("visitors" \in W.unavailable)
    /\ (W.residents = Null) <=> ("residents" \in W.unavailable)
    /\ ("visitors" \in W.unavailable) <=> ~u
    /\ ("residents" \in W.unavailable) <=> ~v
    /\ ("homes" \in W.unavailable) <=> ~w
=============================================================================
