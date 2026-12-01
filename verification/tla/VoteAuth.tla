------------------------------ MODULE VoteAuth ------------------------------
(***************************************************************************)
(* Who may write to governance over HTTP, and at what tick.                *)
(*                                                                         *)
(*   grid/src/api/governance/routes.ts       the three write routes        *)
(*   grid/src/api/governance/_validation.ts  resolveGovernanceActor,       *)
(*                                           ballotWindowOpen              *)
(*                                                                         *)
(* A request carries a caller (the credential the policy hook verified:    *)
(* a Nous of this Grid, or an outsider — a person, a visitor, nobody) and  *)
(* a body. The body may CLAIM any voter and any tick; the model lets it.   *)
(* One proposal is modelled.                                               *)
(*                                                                         *)
(*   Open(c, v, d)     c asks to open the proposal, body names proposer v  *)
(*                     and deadline d.                                     *)
(*   Commit(c, v, t)   c asks to commit a ballot, body names voter v and   *)
(*                     tick t.                                             *)
(*   Reveal(c, v, t)   c asks to reveal, body names voter v and tick t.    *)
(*   Advance           the Grid clock moves one tick.                      *)
(*   Tally             the engine tallies at or after the deadline.        *)
(*                                                                         *)
(* P-VOTEAUTH-01: the proposer / voter recorded is the caller, whatever    *)
(*                the body names.                                          *)
(* P-VOTEAUTH-02: only a Nous of this Grid's registry writes; a refused    *)
(*                request changes nothing.                                 *)
(* P-VOTEAUTH-03: a ballot is taken only while the proposal is open and    *)
(*                the Grid tick is not past the deadline; the recorded     *)
(*                tick is the Grid tick, whatever the body names.          *)
(***************************************************************************)
EXTENDS Naturals

CONSTANTS Nous, Outsiders, MaxTick

ASSUME Nous \cap Outsiders = {}

Callers == Nous \cup Outsiders
Ticks == 0..MaxTick
None == "none"

VARIABLES
    tick,       \* the Grid clock
    status,     \* "none" | "open" | "tallied"
    deadline,   \* the proposal's deadline tick (0 before it is opened)
    proposer,   \* the recorded proposer, or None
    openedBy,   \* ghost: the caller whose request opened it, or None
    openedAt,   \* the recorded opening tick
    ballot,     \* [Callers -> "none" | "committed" | "revealed"], keyed by the RECORDED voter
    madeBy,     \* ghost: [Callers -> Callers \cup {None}] whose request made the ballot recorded under v
    ballotTick, \* [Callers -> Ticks] the tick recorded on the ballot
    madeAt      \* ghost: [Callers -> Ticks] the Grid tick when the ballot was made

vars == <<tick, status, deadline, proposer, openedBy, openedAt, ballot, madeBy, ballotTick, madeAt>>

TypeOK ==
    /\ tick \in Ticks
    /\ status \in {"none", "open", "tallied"}
    /\ deadline \in Ticks
    /\ proposer \in Callers \cup {None}
    /\ openedBy \in Callers \cup {None}
    /\ openedAt \in Ticks
    /\ ballot \in [Callers -> {"none", "committed", "revealed"}]
    /\ madeBy \in [Callers -> Callers \cup {None}]
    /\ ballotTick \in [Callers -> Ticks]
    /\ madeAt \in [Callers -> Ticks]

Init ==
    /\ tick = 0
    /\ status = "none"
    /\ deadline = 0
    /\ proposer = None
    /\ openedBy = None
    /\ openedAt = 0
    /\ ballot = [v \in Callers |-> "none"]
    /\ madeBy = [v \in Callers |-> None]
    /\ ballotTick = [v \in Callers |-> 0]
    /\ madeAt = [v \in Callers |-> 0]

\* resolveGovernanceActor: the actor is the caller, and only a registered Nous.
Actor(c) == c \in Nous

\* ballotWindowOpen: open, and the Grid tick not past the deadline.
WindowOpen == status = "open" /\ tick <= deadline

\* POST /governance/proposals. v (body proposer) is not read.
Open(c, v, d) ==
    IF Actor(c) /\ status = "none" /\ d > tick
    THEN /\ status' = "open"
         /\ deadline' = d
         /\ proposer' = c
         /\ openedBy' = c
         /\ openedAt' = tick
         /\ UNCHANGED <<tick, ballot, madeBy, ballotTick, madeAt>>
    ELSE UNCHANGED vars

\* POST …/ballots/commit. v (body voter) and t (body tick) are not read.
Commit(c, v, t) ==
    IF Actor(c) /\ WindowOpen /\ ballot[c] = "none"
    THEN /\ ballot' = [ballot EXCEPT ![c] = "committed"]
         /\ madeBy' = [madeBy EXCEPT ![c] = c]
         /\ ballotTick' = [ballotTick EXCEPT ![c] = tick]
         /\ madeAt' = [madeAt EXCEPT ![c] = tick]
         /\ UNCHANGED <<tick, status, deadline, proposer, openedBy, openedAt>>
    ELSE UNCHANGED vars

\* POST …/ballots/reveal. v and t are not read.
Reveal(c, v, t) ==
    IF Actor(c) /\ WindowOpen /\ ballot[c] = "committed"
    THEN /\ ballot' = [ballot EXCEPT ![c] = "revealed"]
         /\ UNCHANGED <<tick, status, deadline, proposer, openedBy, openedAt, madeBy, ballotTick, madeAt>>
    ELSE UNCHANGED vars

Advance ==
    /\ tick < MaxTick
    /\ tick' = tick + 1
    /\ UNCHANGED <<status, deadline, proposer, openedBy, openedAt, ballot, madeBy, ballotTick, madeAt>>

\* GovernanceEngine.onTickClosed: tallied once the tick reaches the deadline.
Tally ==
    /\ status = "open" /\ tick >= deadline
    /\ status' = "tallied"
    /\ UNCHANGED <<tick, deadline, proposer, openedBy, openedAt, ballot, madeBy, ballotTick, madeAt>>

Next ==
    \/ \E c \in Callers, v \in Callers, d \in Ticks : Open(c, v, d)
    \/ \E c \in Callers, v \in Callers, t \in Ticks : Commit(c, v, t)
    \/ \E c \in Callers, v \in Callers, t \in Ticks : Reveal(c, v, t)
    \/ Advance
    \/ Tally

Spec == Init /\ [][Next]_vars

\* P-VOTEAUTH-01: every ballot is recorded under the caller who made it; so is the proposal.
VoterIsCaller ==
    /\ \A v \in Callers : ballot[v] # "none" => madeBy[v] = v
    /\ proposer = openedBy

\* P-VOTEAUTH-02: only a Nous of the registry proposes or votes.
OnlyNousWrite ==
    /\ \A v \in Callers : ballot[v] # "none" => v \in Nous
    /\ proposer # None => proposer \in Nous

\* P-VOTEAUTH-03: the recorded tick is the Grid tick at the request, and it is not past the deadline.
BallotInWindow ==
    \A v \in Callers : ballot[v] # "none" =>
        /\ ballotTick[v] = madeAt[v]
        /\ ballotTick[v] <= deadline
        /\ status # "none"

\* P-VOTEAUTH-02: an outsider's request is a stutter step, whatever its body says.
OutsiderChangesNothing ==
    [][\A c \in Outsiders, v \in Callers, t \in Ticks :
        (Open(c, v, t) \/ Commit(c, v, t) \/ Reveal(c, v, t)) => UNCHANGED vars]_vars

\* P-VOTEAUTH-03: once tallied, or once the tick is past the deadline, no ballot changes.
ClosedIsFinal ==
    [][(status = "tallied" \/ (status = "open" /\ tick > deadline)) => ballot' = ballot]_vars
=============================================================================
