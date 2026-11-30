---------------------------- MODULE VisitorRights ----------------------------
(***************************************************************************)
(* What a visitor may do inside a Grid (D-V3-48 §5.5b, operator            *)
(* 2026-11-29): enter a structure that is open or lists its DID, and       *)
(* leave it again. A visitor owns no land, builds nothing, furnishes       *)
(* nothing, sets no entry policy; the civic obligation (D-MONEY-10) never  *)
(* charges it and never denies it.                                          *)
(*                                                                         *)
(*   grid/src/api/server.ts            policy 'visitor_pass_or_civic_did'  *)
(*   grid/src/api/routes/civic-parcels.ts  entrantOf, join / leave         *)
(*   grid/src/civic/parcel-registry.ts     join (the entry rule)           *)
(*   grid/src/economy/civic-due-driver.ts  listDutyMembers (the charge)    *)
(*   grid/src/api/civic-duty-gate.ts       civicDutyDenies (the denial)    *)
(*                                                                         *)
(*   Issue(v) / Revoke(v)      the border gives or takes v's pass.         *)
(*   SetPolicy(p, s, l)        p's owner makes it open or private, with a  *)
(*                             list of DIDs that may enter.                *)
(*   Join(x, p) / Leave(x, p)  x asks to enter / leave p.                  *)
(*   Write(x, p, k)            x asks for any other parcel act k.          *)
(*   Charge / Miss(c)          the obligation charges; c misses a period.  *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets

CONSTANTS Visitors, Citizens, Places, MaxSteps

ASSUME Visitors \cap Citizens = {} /\ Visitors # {} /\ Citizens # {}

Actors == Visitors \cup Citizens
Kinds  == {"purchase", "build", "furnish", "entry_policy", "invite", "name", "roles", "bind_shop"}

VARIABLES
    pass,       \* [Visitors -> BOOLEAN] a live pass of this Grid
    owner,      \* [Places -> Citizens \cup {"none"}]
    open,       \* [Places -> BOOLEAN] the structure is open (public)
    list,       \* [Places -> SUBSET Actors] DIDs a private place lets in
    inside,     \* [Places -> SUBSET Actors] who is in the structure
    lastJoin,   \* ghost: the last join and the facts at that moment
    lastWrite,  \* ghost: the last other parcel act and its answer
    charged,    \* the DIDs the last Charge charged
    missed,     \* the citizens that missed a period (denied until they pay)
    lastDeny,   \* ghost: the last request judged by the duty gate
    steps

vars == <<pass, owner, open, list, inside, lastJoin, lastWrite, charged, missed, lastDeny, steps>>

NoJoin  == [valid |-> FALSE, who |-> "none", ok |-> FALSE, wasOpen |-> FALSE, listed |-> FALSE, hadPass |-> FALSE]
NoWrite == [valid |-> FALSE, who |-> "none", ok |-> FALSE]
NoDeny  == [valid |-> FALSE, who |-> "none", denied |-> FALSE]

TypeOK ==
    /\ pass \in [Visitors -> BOOLEAN]
    /\ owner \in [Places -> Citizens \cup {"none"}]
    /\ open \in [Places -> BOOLEAN]
    /\ list \in [Places -> SUBSET Actors]
    /\ inside \in [Places -> SUBSET Actors]
    /\ charged \subseteq Actors
    /\ missed \subseteq Citizens
    /\ steps \in 0..MaxSteps

Init ==
    /\ pass = [v \in Visitors |-> FALSE]
    /\ owner \in [Places -> Citizens \cup {"none"}]
    /\ open \in [Places -> BOOLEAN]
    /\ list = [p \in Places |-> {}]
    /\ inside = [p \in Places |-> {}]
    /\ lastJoin = NoJoin
    /\ lastWrite = NoWrite
    /\ charged = {}
    /\ missed = {}
    /\ lastDeny = NoDeny
    /\ steps = 0

Step == steps < MaxSteps /\ steps' = steps + 1

\* The tier at the policy hook: a citizen by its Civic-DID; a visitor only with a live pass.
Speaks(x) == x \in Citizens \/ (x \in Visitors /\ pass[x])

Issue(v)  == /\ Step /\ pass' = [pass EXCEPT ![v] = TRUE]
             /\ UNCHANGED <<owner, open, list, inside, lastJoin, lastWrite, charged, missed, lastDeny>>
Revoke(v) == /\ Step /\ pass' = [pass EXCEPT ![v] = FALSE]
             /\ UNCHANGED <<owner, open, list, inside, lastJoin, lastWrite, charged, missed, lastDeny>>

SetPolicy(p, s, l) ==
    /\ Step /\ owner[p] # "none"
    /\ open' = [open EXCEPT ![p] = s] /\ list' = [list EXCEPT ![p] = l]
    /\ UNCHANGED <<pass, owner, inside, lastJoin, lastWrite, charged, missed, lastDeny>>

\* join: the tier (entrantOf) then the registry's rule: owner, open, or listed.
Join(x, p) ==
    LET ok == Speaks(x) /\ owner[p] # "none" /\ (owner[p] = x \/ open[p] \/ x \in list[p])
    IN /\ Step
       /\ inside' = IF ok THEN [inside EXCEPT ![p] = @ \cup {x}] ELSE inside
       /\ lastJoin' = [valid |-> TRUE, who |-> x, ok |-> ok, wasOpen |-> open[p], listed |-> x \in list[p],
                       hadPass |-> x \in Visitors /\ pass[x]]
       /\ lastDeny' = [valid |-> TRUE, who |-> x, denied |-> x \in missed]
       /\ UNCHANGED <<pass, owner, open, list, lastWrite, charged, missed>>

Leave(x, p) ==
    /\ Step /\ Speaks(x) /\ x \in inside[p]
    /\ inside' = [inside EXCEPT ![p] = @ \ {x}]
    /\ UNCHANGED <<pass, owner, open, list, lastJoin, lastWrite, charged, missed, lastDeny>>

\* Every other parcel act is civic_did_required: a citizen only (and, for most, the owner).
Write(x, p, k) ==
    LET ok == x \in Citizens /\ x \notin missed
    IN /\ Step
       /\ owner' = IF ok /\ k = "purchase" /\ owner[p] = "none" THEN [owner EXCEPT ![p] = x] ELSE owner
       /\ lastWrite' = [valid |-> TRUE, who |-> x, ok |-> ok]
       /\ lastDeny' = [valid |-> TRUE, who |-> x, denied |-> x \in missed]
       /\ UNCHANGED <<pass, open, list, inside, lastJoin, charged, missed>>

\* listDutyMembers: the active Civic-DIDs of this Grid. A pass is not a Civic-DID.
Charge  == /\ Step /\ charged' = Citizens
           /\ UNCHANGED <<pass, owner, open, list, inside, lastJoin, lastWrite, missed, lastDeny>>
Miss(c) == /\ Step /\ missed' = missed \cup {c}
           /\ UNCHANGED <<pass, owner, open, list, inside, lastJoin, lastWrite, charged, lastDeny>>

Next ==
    \/ \E v \in Visitors : Issue(v) \/ Revoke(v)
    \/ \E p \in Places, s \in BOOLEAN, l \in SUBSET Actors : SetPolicy(p, s, l)
    \/ \E x \in Actors, p \in Places : Join(x, p) \/ Leave(x, p)
    \/ \E x \in Actors, p \in Places, k \in Kinds : Write(x, p, k)
    \/ Charge
    \/ \E c \in Citizens : Miss(c)
    \/ (steps = MaxSteps /\ UNCHANGED vars)   \* the bound: stutter, not deadlock

Spec == Init /\ [][Next]_vars

---------------------------------------------------------------------------
(* P-IMM-11: a visitor is let in only with a live pass, and only where the *)
(* place is open or lists its DID.                                          *)
VisitorEntersOnlyOpenOrListed ==
    (lastJoin.valid /\ lastJoin.ok /\ lastJoin.who \in Visitors)
        => (lastJoin.hadPass /\ (lastJoin.wasOpen \/ lastJoin.listed))

(* P-IMM-11: and nothing else on a parcel: it owns no land, and no other   *)
(* parcel act of a visitor is ever done.                                    *)
VisitorWritesNothingElse ==
    /\ \A p \in Places : owner[p] \notin Visitors
    /\ (lastWrite.valid /\ lastWrite.ok) => lastWrite.who \in Citizens

(* P-IMM-06: the obligation charges citizens only, never denies a visitor. *)
VisitorNeverChargedNorDenied ==
    /\ charged \cap Visitors = {}
    /\ (lastDeny.valid /\ lastDeny.denied) => lastDeny.who \in Citizens

=============================================================================
