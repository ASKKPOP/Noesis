---------------------------- MODULE Immigration ----------------------------
(***************************************************************************)
(* The border of a Grid (D-V3-48, Genesis Immigration Center, Area B):     *)
(* passports, visitor passes, citizenship, sanctions and the inside gate.  *)
(*                                                                         *)
(*   grid/src/immigration/border.ts      admit, decideAdmission            *)
(*   grid/src/immigration/pass.ts        issuePass, verifyPass, revokePass *)
(*   grid/src/api/preHandlers/tryDid.ts  a live pass -> tier 'visitor'     *)
(*   grid/src/api/preHandlers/insideGate.ts  gateDecision, citizenStateOf  *)
(*   grid/src/economy/civic-due-driver.ts    listDutyMembers               *)
(*                                                                         *)
(* Home is this Grid; Other is a second Grid. A passport is a DID the      *)
(* Portal may know. civic[d] are the Grids where d holds an active         *)
(* Civic-DID; frozen[d] and exiled[d] are the Grids that froze or exiled d *)
(* (Police v3: an exile leaves the Civic-DID active, it is recorded only). *)
(*                                                                         *)
(*   Arrive(d)          the Portal comes to know d (an account, a key).    *)
(*   Admit(d)           the border decides (decision order of admit):      *)
(*                      standing, Home's freeze/exile, citizen, private,   *)
(*                      foreign confirmation, then a visitor pass.         *)
(*   Expire(d)          d's pass runs out.                                 *)
(*   Revoke(d)          d's pass is revoked.                               *)
(*   Join(d, g)         g's Polis approves d: a Civic-DID in g. The ONLY   *)
(*                      way a Civic-DID is made (D-V3-33).                 *)
(*   Sanction(d, g, k)  g freezes or exiles its citizen d.                 *)
(*   Restart            the Grid restarts: passes (in the database) and    *)
(*                      Civic-DIDs survive; nothing else is kept.          *)
(*   SwitchMode         report <-> enforce (GRID_IMMIGRATION_MODE).        *)
(*   SetIssuer(up)      the Other Grid becomes reachable or not.           *)
(*   SetVisibility(p)   Home becomes private or public.                    *)
(*   Enter(d, cls)      d asks for an inside or outside route.             *)
(*   Charge             the civic obligation charges its members.          *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets, TLC

CONSTANTS DIDs, Home, Other, MaxSteps

Grids == {Home, Other}
ASSUME Home # Other /\ DIDs # {}

VARIABLES
    known,      \* [DIDs -> BOOLEAN]  the Portal knows the passport
    civic,      \* [DIDs -> SUBSET Grids]  an active Civic-DID in each
    approved,   \* [DIDs -> SUBSET Grids]  ghost: the Polis of g approved d
    frozen,     \* [DIDs -> SUBSET Grids]
    exiled,     \* [DIDs -> SUBSET Grids]
    pass,       \* [DIDs -> BOOLEAN]  a live visitor pass of Home
    issuerUp,   \* the Other Grid answers
    private,    \* Home is private
    mode,       \* "report" | "enforce"
    lastIssue,  \* ghost: the facts at the last pass issue (valid = FALSE before the first)
    lastAdmit,  \* ghost: the last border decision and whether Home had barred the passport
    stale,      \* [DIDs -> SUBSET Grids] the Portal still lists a citizenship its Grid froze (lag)
    lastEntry,  \* ghost: the last inside request and the gate's answer (valid = FALSE before the first)
    charged,    \* the DIDs the last Charge charged
    steps

vars == <<known, civic, approved, frozen, exiled, pass, issuerUp, private, mode,
          lastIssue, lastAdmit, stale, lastEntry, charged, steps>>

\* ── What the code computes ──────────────────────────────────────────────
\* In force = active and not frozen (Area A, computeStanding).
InForce(d) == civic[d] \ frozen[d]
\* Home froze or exiled d.
BarredHome(d) == Home \in frozen[d] \/ Home \in exiled[d]
\* Other Grids the Portal's record lists as citizenships (decideAdmission step 6). The record may
\* lag: `stale` are citizenships a Grid froze that the Portal still shows.
ForeignGrids(d) == (InForce(d) \cup stale[d]) \ {Home}
\* P-IMM-02: the Other Grid's answer through the Portal: "confirmed" only for an in-force
\* citizenship it holds; "not_in_force" for one it froze; nothing when it is down.
IssuerAnswer(d, g) ==
    IF ~issuerUp THEN "unreachable"
    ELSE IF g \in InForce(d) THEN "confirmed" ELSE "not_in_force"
\* Lead ruling 2026-11-29: a citizenship not in force at home is ignored; only an unknowable answer
\* refuses.
ForeignConfirmed(d) == \A g \in ForeignGrids(d) : IssuerAnswer(d, g) # "unreachable"

\* decideAdmission, branch for branch (proof is modelled as always shown; a bad proof is a
\* refusal that changes nothing).
Decision(d) ==
    IF ~known[d] THEN "unknown_did"
    ELSE IF Home \in frozen[d] THEN "frozen"
    ELSE IF Home \in exiled[d] THEN "exiled"
    ELSE IF Home \in InForce(d) THEN "citizen"
    ELSE IF private THEN "not_permitted"
    ELSE IF ForeignGrids(d) # {} /\ ~ForeignConfirmed(d) THEN "foreign_unconfirmed"
    ELSE "visit"

\* The same decision were the Portal's record up to date (no stale citizenships).
DecisionSynced(d) ==
    IF ~known[d] THEN "unknown_did"
    ELSE IF Home \in frozen[d] THEN "frozen"
    ELSE IF Home \in exiled[d] THEN "exiled"
    ELSE IF Home \in InForce(d) THEN "citizen"
    ELSE IF private THEN "not_permitted"
    ELSE IF (InForce(d) \ {Home}) # {} /\ ~issuerUp THEN "foreign_unconfirmed"
    ELSE "visit"

\* tryDid + citizenStateOf + gateDecision: the tier the gate sees and its answer.
Tier(d) ==
    IF pass[d] /\ ~BarredHome(d) THEN "visitor"
    ELSE IF Home \in civic[d] THEN "civic_member"
    ELSE "anonymous"
CitizenState(d) ==
    IF Home \in frozen[d] THEN "frozen"
    ELSE IF Home \in exiled[d] THEN "exiled"
    ELSE IF Home \in InForce(d) THEN "citizen" ELSE "none"
GateAllows(d) ==
    \/ Tier(d) = "visitor"
    \/ (Tier(d) = "civic_member" /\ CitizenState(d) = "citizen")

\* listDutyMembers: active Civic-DIDs of Home (Nous only in the code; all DIDs here are Nous).
DutyMembers == {d \in DIDs : Home \in civic[d]}

\* ── Actions ─────────────────────────────────────────────────────────────
Init ==
    /\ known = [d \in DIDs |-> FALSE]
    /\ civic = [d \in DIDs |-> {}]
    /\ approved = [d \in DIDs |-> {}]
    /\ frozen = [d \in DIDs |-> {}]
    /\ exiled = [d \in DIDs |-> {}]
    /\ pass = [d \in DIDs |-> FALSE]
    /\ issuerUp \in BOOLEAN
    /\ private = FALSE
    /\ mode = "report"
    /\ lastIssue = [valid |-> FALSE]
    /\ lastAdmit = [valid |-> FALSE]
    /\ stale = [d \in DIDs |-> {}]
    /\ lastEntry = [valid |-> FALSE]
    /\ charged = {}
    /\ steps = 0

Step == steps < MaxSteps /\ steps' = steps + 1

Arrive(d) ==
    /\ Step /\ ~known[d]
    /\ known' = [known EXCEPT ![d] = TRUE]
    /\ UNCHANGED <<civic, approved, frozen, exiled, pass, issuerUp, private, mode, lastIssue, lastAdmit, stale, lastEntry, charged>>

\* admit: a pass is the only write; a Civic-DID is never touched (P-IMM-05).
Admit(d) ==
    /\ Step
    /\ lastAdmit' = [valid |-> TRUE, barred |-> BarredHome(d), result |-> Decision(d)]
    /\ IF Decision(d) = "visit"
         THEN /\ pass' = [pass EXCEPT ![d] = TRUE]
              /\ lastIssue' = [valid |-> TRUE, did |-> d, known |-> known[d], barred |-> BarredHome(d),
                               citizen |-> Home \in InForce(d), private |-> private,
                               foreignOk |-> (ForeignGrids(d) = {} \/ ForeignConfirmed(d))]
         ELSE UNCHANGED <<pass, lastIssue>>
    /\ UNCHANGED <<known, civic, approved, frozen, exiled, issuerUp, private, mode, lastEntry, charged, stale>>

Expire(d) ==
    /\ Step /\ pass[d]
    /\ pass' = [pass EXCEPT ![d] = FALSE]
    /\ UNCHANGED <<known, civic, approved, frozen, exiled, issuerUp, private, mode, lastIssue, lastAdmit, stale, lastEntry, charged>>

Revoke(d) == Expire(d)

\* The Polis approves a known passport (Portal pre-screen -> Polis, D-V3-33).
Join(d, g) ==
    /\ Step /\ known[d] /\ g \notin civic[d] /\ g \notin exiled[d]
    /\ approved' = [approved EXCEPT ![d] = @ \cup {g}]
    /\ civic' = [civic EXCEPT ![d] = @ \cup {g}]
    /\ UNCHANGED <<known, frozen, exiled, pass, issuerUp, private, mode, lastIssue, lastAdmit, stale, lastEntry, charged>>

\* A freeze at the Other Grid may not have reached the Portal's record yet (lag).
Sanction(d, g, k) ==
    /\ Step /\ g \in civic[d]
    /\ IF k = "freeze"
         THEN /\ frozen' = [frozen EXCEPT ![d] = @ \cup {g}] /\ UNCHANGED exiled
              /\ \E lag \in BOOLEAN :
                    stale' = IF lag /\ g # Home /\ g \notin frozen[d]
                               THEN [stale EXCEPT ![d] = @ \cup {g}] ELSE stale
         ELSE /\ exiled' = [exiled EXCEPT ![d] = @ \cup {g}] /\ UNCHANGED <<frozen, stale>>
    /\ UNCHANGED <<known, civic, approved, pass, issuerUp, private, mode, lastIssue, lastAdmit, lastEntry, charged>>

\* The Portal's record catches up with the Grids.
PortalSync(d) ==
    /\ Step /\ stale[d] # {}
    /\ stale' = [stale EXCEPT ![d] = {}]
    /\ UNCHANGED <<known, civic, approved, frozen, exiled, pass, issuerUp, private, mode, lastIssue, lastAdmit, lastEntry, charged>>

Restart ==
    /\ Step
    /\ lastEntry' = [valid |-> FALSE]
    /\ UNCHANGED <<known, civic, approved, frozen, exiled, pass, issuerUp, private, mode, lastIssue, lastAdmit, stale, charged>>

SwitchMode ==
    /\ Step
    /\ mode' = IF mode = "report" THEN "enforce" ELSE "report"
    /\ UNCHANGED <<known, civic, approved, frozen, exiled, pass, issuerUp, private, lastIssue, lastAdmit, stale, lastEntry, charged>>

SetIssuer(up) ==
    /\ Step /\ issuerUp # up
    /\ issuerUp' = up
    /\ UNCHANGED <<known, civic, approved, frozen, exiled, pass, private, mode, lastIssue, lastAdmit, stale, lastEntry, charged>>

SetVisibility(p) ==
    /\ Step /\ private # p
    /\ private' = p
    /\ UNCHANGED <<known, civic, approved, frozen, exiled, pass, issuerUp, mode, lastIssue, lastAdmit, stale, lastEntry, charged>>

\* report mode lets the request through (and logs); enforce answers by the gate.
\* Outside routes never consult the border: they are served whatever its state.
Enter(d, cls) ==
    /\ Step
    /\ lastEntry' = [valid |-> TRUE, did |-> d, mode |-> mode, cls |-> cls,
                     served |-> (cls = "outside" \/ mode = "report" \/ GateAllows(d)),
                     hasPass |-> pass[d], barred |-> BarredHome(d),
                     inForce |-> Home \in InForce(d)]
    /\ UNCHANGED <<known, civic, approved, frozen, exiled, pass, issuerUp, private, mode, lastIssue, lastAdmit, stale, charged>>

Charge ==
    /\ Step
    /\ charged' = DutyMembers
    /\ UNCHANGED <<known, civic, approved, frozen, exiled, pass, issuerUp, private, mode, lastIssue, lastAdmit, stale, lastEntry>>

Next ==
    \/ \E d \in DIDs : Arrive(d) \/ Admit(d) \/ Expire(d) \/ Revoke(d) \/ PortalSync(d)
    \/ \E d \in DIDs, cls \in {"inside", "outside"} : Enter(d, cls)
    \/ \E d \in DIDs, g \in Grids : Join(d, g)
    \/ \E d \in DIDs, g \in Grids, k \in {"freeze", "exile"} : Sanction(d, g, k)
    \/ Restart \/ SwitchMode \/ Charge
    \/ \E up \in BOOLEAN : SetIssuer(up)
    \/ \E p \in BOOLEAN : SetVisibility(p)
    \/ (steps = MaxSteps /\ UNCHANGED vars)   \* the bound: stutter, not deadlock

Spec == Init /\ [][Next]_vars

Symmetry == Permutations(DIDs)

\* ── Invariants ──────────────────────────────────────────────────────────
\* P-IMM-01 (Area A's rule, as the border uses it over time): the gate and the border count a
\* citizen here only with an active, unfrozen Civic-DID here — whatever Join / Sanction did before.
StandingCitizenInForce ==
    \A d \in DIDs : (CitizenState(d) = "citizen" \/ Decision(d) = "citizen")
                        => (Home \in civic[d] /\ Home \notin frozen[d])

\* P-IMM-07 (outside half): every outside route is served, whatever the caller and the border.
OutsideAlwaysServed == (lastEntry.valid /\ lastEntry.cls = "outside") => lastEntry.served

TypeOK ==
    /\ known \in [DIDs -> BOOLEAN]
    /\ civic \in [DIDs -> SUBSET Grids] /\ approved \in [DIDs -> SUBSET Grids]
    /\ frozen \in [DIDs -> SUBSET Grids] /\ exiled \in [DIDs -> SUBSET Grids]
    /\ pass \in [DIDs -> BOOLEAN]
    /\ issuerUp \in BOOLEAN /\ private \in BOOLEAN
    /\ mode \in {"report", "enforce"}
    /\ charged \subseteq DIDs
    /\ stale \in [DIDs -> SUBSET Grids]
    /\ (lastAdmit.valid => lastAdmit.result \in {"unknown_did", "frozen", "exiled", "citizen",
                                                  "not_permitted", "foreign_unconfirmed", "visit"})
    /\ steps \in 0..MaxSteps

\* P-IMM-09: one passport, one answer — whenever the issuing Grid answers, the border's decision
\* is the one it would make with the Portal's record up to date: a citizenship not in force at
\* its home Grid never changes it.
OneAnswer == issuerUp => \A d \in DIDs : Decision(d) = DecisionSynced(d)

\* P-IMM-03: a DID Home froze or exiled is never admitted — no pass was issued to it while
\* barred, and it is not served an inside route in enforce mode.
SanctionedNeverAdmitted ==
    /\ (lastAdmit.valid /\ lastAdmit.barred => lastAdmit.result \notin {"citizen", "visit"})
    /\ (lastIssue.valid => ~lastIssue.barred)
    /\ (lastEntry.valid /\ lastEntry.cls = "inside" /\ lastEntry.mode = "enforce" /\ lastEntry.served
            => ~lastEntry.barred)

\* P-IMM-04: a pass is issued only after a passing standing (known, not barred, not a citizen,
\* Grid public) and, for a foreign citizen, every foreign citizenship confirmed.
PassOnlyAfterChecks ==
    lastIssue.valid =>
        /\ lastIssue.known /\ ~lastIssue.barred /\ ~lastIssue.citizen
        /\ ~lastIssue.private /\ lastIssue.foreignOk

\* P-IMM-05: no Civic-DID without its Polis's approval (admit never makes one).
NoCivicWithoutPolis == \A d \in DIDs : civic[d] \subseteq approved[d]

\* P-IMM-06: the civic obligation charges citizens only, never a pass-only holder.
ChargesCitizensOnly == \A d \in charged : Home \in civic[d]

\* P-IMM-07 + P-IMM-08: in enforce mode an inside route is served only to a live pass not barred
\* here, or an in-force, unexiled citizen.
NoInsideWithoutPassOrCitizenship ==
    (lastEntry.valid /\ lastEntry.cls = "inside" /\ lastEntry.mode = "enforce" /\ lastEntry.served) =>
        \/ (lastEntry.hasPass /\ ~lastEntry.barred)
        \/ (lastEntry.inForce /\ ~lastEntry.barred)
=============================================================================
