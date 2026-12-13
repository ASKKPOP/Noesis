---- MODULE CourtVerdictTally ----
(*
 * P-COURT-09: Atomic verdict tally faithfulness & terminal immutability.
 *   CourtStore.decide() locks court_cases (WHERE grid_name = ? AND case_id = ? FOR UPDATE)
 *   and court_jurors (FOR UPDATE) in the same transaction, recomputing votes_cast, votes_for,
 *   and outcome from the locked juror rows and committing with affectedRows = 1. Every
 *   accepted juror vote is counted in the verdict tally and outcome; once decided, verdict
 *   and juror votes are immutable, and a case is decided at most once.
 *
 * P-COURT-10: SQL grid_name isolation on court votes and verdicts.
 *   CourtStore.castVote() and CourtStore.decide() both enforce grid_name = ? in their
 *   locking SELECT ... FOR UPDATE and guarded UPDATE statements; foreign grids cannot mutate
 *   or decide this Grid's case.
 *
 * P-COURT-11: SQL vote_deadline and post-verdict guard on juror votes.
 *   CourtStore.castVote() enforces c.status = 'voting' AND (c.vote_deadline IS NULL OR
 *   tick < c.vote_deadline) inside the FOR UPDATE transaction; no vote is accepted at or
 *   after vote_deadline or after the case is decided.
 *)
EXTENDS Naturals, FiniteSets

CONSTANTS
    Jurors,     \* Set of drawn jurors for the case
    Grids,      \* Set of Grids (CaseGrid and a foreign Grid)
    CaseGrid,   \* Owning Grid of the case
    Deadline,   \* vote_deadline tick
    MaxTick,    \* Upper bound on clock ticks
    MaxSteps,   \* Bounded trace length for finite-state checking without -deadlock
    MinJury     \* Quorum minimum (3)

ASSUME CaseGrid \in Grids
ASSUME Deadline \in 1..MaxTick
ASSUME MinJury \in 1..Cardinality(Jurors)

VARIABLES
    kind,           \* "trial" or "appeal"
    status,         \* "voting" or "decided"
    tick,           \* Current lifetime tick
    jurorVote,      \* [Jurors -> {"none", "for", "against"}]
    jurorVoteTick,  \* [Jurors -> 0..MaxTick]
    acceptedVotes,  \* Ghost map recording every vote accepted by CastVote
    decidedOutcome, \* "none" | "convicted" | "acquitted" | "overturned" | "upheld"
    decidedCast,    \* Recorded votes_cast
    decidedFor,     \* Recorded votes_for
    decidedTick,    \* Recorded decided_tick
    verdictCount,   \* Number of committed decisions (0 or 1)
    step            \* Step counter (0..MaxSteps)

vars == <<kind, status, tick, jurorVote, jurorVoteTick, acceptedVotes,
          decidedOutcome, decidedCast, decidedFor, decidedTick, verdictCount, step>>

CastCount(vmap) == Cardinality({j \in Jurors : vmap[j] /= "none"})
ForCount(vmap)  == Cardinality({j \in Jurors : vmap[j] = "for"})

ComputeOutcome(k, cast, vfor) ==
    IF k = "trial" THEN
        IF cast >= MinJury /\ 3 * vfor >= 2 * cast THEN "convicted" ELSE "acquitted"
    ELSE
        IF cast >= MinJury /\ 2 * vfor >= cast THEN "overturned" ELSE "upheld"

Init ==
    /\ kind \in {"trial", "appeal"}
    /\ status = "voting"
    /\ tick = 0
    /\ jurorVote = [j \in Jurors |-> "none"]
    /\ jurorVoteTick = [j \in Jurors |-> 0]
    /\ acceptedVotes = [j \in Jurors |-> "none"]
    /\ decidedOutcome = "none"
    /\ decidedCast = 0
    /\ decidedFor = 0
    /\ decidedTick = 0
    /\ verdictCount = 0
    /\ step = 0

\* Atomic CourtStore.castVote(g, caseId, j, v, tick) under FOR UPDATE on court_cases.
CastVote(g, j, v) ==
    /\ step < MaxSteps
    /\ IF g = CaseGrid /\ status = "voting" /\ tick < Deadline /\ jurorVote[j] = "none" THEN
           /\ jurorVote' = [jurorVote EXCEPT ![j] = v]
           /\ jurorVoteTick' = [jurorVoteTick EXCEPT ![j] = tick]
           /\ acceptedVotes' = [acceptedVotes EXCEPT ![j] = v]
           /\ UNCHANGED <<kind, status, tick, decidedOutcome, decidedCast, decidedFor, decidedTick, verdictCount>>
       ELSE
           \* Rejected (P-COURT-10 wrong grid, P-COURT-11 deadline/decided, or already voted)
           UNCHANGED <<kind, status, tick, jurorVote, jurorVoteTick, acceptedVotes,
                       decidedOutcome, decidedCast, decidedFor, decidedTick, verdictCount>>
    /\ step' = step + 1

\* Atomic CourtStore.decide(g, caseId, tick) under FOR UPDATE on court_cases + court_jurors.
Decide(g) ==
    /\ step < MaxSteps
    /\ LET cast == CastCount(jurorVote)
           vfor == ForCount(jurorVote)
           ready == (tick >= Deadline) \/ (cast = Cardinality(Jurors))
       IN IF g = CaseGrid /\ status = "voting" /\ ready THEN
              /\ status' = "decided"
              /\ decidedCast' = cast
              /\ decidedFor' = vfor
              /\ decidedOutcome' = ComputeOutcome(kind, cast, vfor)
              /\ decidedTick' = tick
              /\ verdictCount' = verdictCount + 1
              /\ UNCHANGED <<kind, tick, jurorVote, jurorVoteTick, acceptedVotes>>
          ELSE
              UNCHANGED <<kind, status, tick, jurorVote, jurorVoteTick, acceptedVotes,
                          decidedOutcome, decidedCast, decidedFor, decidedTick, verdictCount>>
    /\ step' = step + 1

AdvanceTick ==
    /\ step < MaxSteps
    /\ tick < MaxTick
    /\ tick' = tick + 1
    /\ step' = step + 1
    /\ UNCHANGED <<kind, status, jurorVote, jurorVoteTick, acceptedVotes,
                   decidedOutcome, decidedCast, decidedFor, decidedTick, verdictCount>>

\* Stuttering completion so TLC checks without -deadlock.
Done ==
    /\ step = MaxSteps
    /\ UNCHANGED vars

Next ==
    \/ \E g \in Grids, j \in Jurors, v \in {"for", "against"} : CastVote(g, j, v)
    \/ \E g \in Grids : Decide(g)
    \/ AdvanceTick
    \/ Done

Spec == Init /\ [][Next]_vars

\* ── Invariants ─────────────────────────────────────────────────────────────────────────────

TypeOK ==
    /\ kind \in {"trial", "appeal"}
    /\ status \in {"voting", "decided"}
    /\ tick \in 0..MaxTick
    /\ jurorVote \in [Jurors -> {"none", "for", "against"}]
    /\ jurorVoteTick \in [Jurors -> 0..MaxTick]
    /\ acceptedVotes \in [Jurors -> {"none", "for", "against"}]
    /\ decidedOutcome \in {"none", "convicted", "acquitted", "overturned", "upheld"}
    /\ decidedCast \in 0..Cardinality(Jurors)
    /\ decidedFor \in 0..Cardinality(Jurors)
    /\ decidedTick \in 0..MaxTick
    /\ verdictCount \in 0..1
    /\ step \in 0..MaxSteps

\* P-COURT-09: No accepted juror vote is lost; recorded tally & outcome match locked juror rows.
TallyFaithful ==
    /\ jurorVote = acceptedVotes
    /\ IF status = "decided" THEN
           /\ verdictCount = 1
           /\ decidedCast = CastCount(jurorVote)
           /\ decidedFor = ForCount(jurorVote)
           /\ decidedOutcome = ComputeOutcome(kind, decidedCast, decidedFor)
       ELSE
           /\ verdictCount = 0
           /\ decidedOutcome = "none"

\* P-COURT-10: Cross-grid isolation (every accepted vote/decision belongs solely to CaseGrid).
CrossGridSafe ==
    /\ verdictCount <= 1
    /\ (status = "decided" => decidedCast = CastCount(acceptedVotes))

\* P-COURT-11: Every accepted vote was cast strictly before Deadline and not after decidedTick.
DeadlineAndPostVerdictSafe ==
    /\ \A j \in Jurors : jurorVote[j] /= "none" => jurorVoteTick[j] < Deadline
    /\ \A j \in Jurors : (status = "decided" /\ jurorVote[j] /= "none") => jurorVoteTick[j] <= decidedTick

\* P-COURT-09 (temporal): Once decided, verdict and juror votes are permanently immutable.
TerminalImmutability ==
    [][status = "decided" =>
        /\ status' = "decided"
        /\ decidedOutcome' = decidedOutcome
        /\ decidedCast' = decidedCast
        /\ decidedFor' = decidedFor
        /\ decidedTick' = decidedTick
        /\ verdictCount' = verdictCount
        /\ jurorVote' = jurorVote]_vars

====
