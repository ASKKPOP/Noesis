------------------------------ MODULE VoteKeep ------------------------------
(* Votes that survive a restart. Model of grid/src/governance/{store,ballot-box,engine}.ts with the
   MySQL tables as the only state a restart keeps.
   The Grid clock (`tick`) restarts from 0 on every boot; `base` is the ticks of every earlier boot.
   A vote operation is two steps (the database is read, then written), so steps can interleave
   unless the store's `exclusive` lock is held.
   P-VOTEKEEP-01: every accepted proposal and ballot is still there after any number of restarts.
   P-VOTEKEEP-02: the voting window is the ticks the Grid ran: restarts neither shorten nor lengthen
                  it, and an open proposal is eventually tallied (liveness).
   P-VOTEKEEP-03: vote operations never overlap, so a proposal is tallied at most once and the tally
                  counts exactly the reveals accepted; nothing is accepted after the tally read.
   P-VOTEKEEP-04: a database write that fails changes nothing; the proposal stays open and is
                  tallied later. *)
EXTENDS Integers, FiniteSets

CONSTANTS Props, Voters, MaxLife, MaxBoots, Spans, Window,
          Locked,    \* TRUE = vote operations hold the store's lock (the code)
          Lifetime   \* TRUE = ticks are stored as lifetime ticks (the code)

VARIABLES tick, base, boots, state, dl, opened, span, ballots, revealed, counted, cast, tallies,
          ops, accepted, fails

vars == <<tick, base, boots, state, dl, opened, span, ballots, revealed, counted, cast, tallies,
          ops, accepted, fails>>

Life == base + tick
\* What the store writes for a tick of this boot, and what it reads back.
Stored(t) == IF Lifetime THEN base + t ELSE t
Read(s) == IF Lifetime THEN s - base ELSE s

Voting(p) == tick <= Read(dl[p])
Revealing(p) == tick > Read(dl[p]) /\ tick <= Read(dl[p]) + Window
Due(p) == tick > Read(dl[p]) /\ (tick > Read(dl[p]) + Window \/ ballots[p] \subseteq revealed[p])
Free == (~Locked) \/ ops = {}

TypeOK ==
    /\ tick \in 0..MaxLife /\ base \in 0..MaxLife /\ boots \in 0..MaxBoots
    /\ state \in [Props -> {"none", "open", "tallied"}]
    /\ dl \in [Props -> 0..(MaxLife * 2)]
    /\ ballots \in [Props -> SUBSET Voters]
    /\ revealed \in [Props -> SUBSET Voters]
    /\ tallies \in [Props -> 0..2]

Init ==
    /\ tick = 0 /\ base = 0 /\ boots = 0
    /\ state = [p \in Props |-> "none"]
    /\ dl = [p \in Props |-> 0]
    /\ opened = [p \in Props |-> 0]
    /\ span = [p \in Props |-> 0]
    /\ ballots = [p \in Props |-> {}]
    /\ revealed = [p \in Props |-> {}]
    /\ counted = [p \in Props |-> {}]
    /\ cast = [p \in Props |-> {}]
    /\ tallies = [p \in Props |-> 0]
    /\ ops = {} /\ accepted = {} /\ fails = 0

\* appendProposalOpened: one insert. `d` is relative to the Grid's clock, as the caller names it.
Open(p, d) ==
    /\ Free /\ state[p] = "none"
    /\ Life + d + Window < MaxLife
    /\ state' = [state EXCEPT ![p] = "open"]
    /\ dl' = [dl EXCEPT ![p] = Stored(tick + d)]
    /\ opened' = [opened EXCEPT ![p] = Life]
    /\ span' = [span EXCEPT ![p] = d]
    /\ UNCHANGED <<tick, base, boots, ballots, revealed, counted, cast, tallies, ops, accepted, fails>>

CommitStart(p, v) ==
    /\ Free /\ state[p] = "open" /\ Voting(p) /\ v \notin ballots[p]
    /\ [k |-> "commit", p |-> p, v |-> v, snap |-> {}, had |-> {}] \notin ops
    /\ ops' = ops \cup {[k |-> "commit", p |-> p, v |-> v, snap |-> {}, had |-> {}]}
    /\ UNCHANGED <<tick, base, boots, state, dl, opened, span, ballots, revealed, counted, cast, tallies, accepted, fails>>

RevealStart(p, v) ==
    /\ Free /\ state[p] = "open" /\ Revealing(p) /\ v \in ballots[p] \ revealed[p]
    /\ [k |-> "reveal", p |-> p, v |-> v, snap |-> {}, had |-> {}] \notin ops
    /\ ops' = ops \cup {[k |-> "reveal", p |-> p, v |-> v, snap |-> {}, had |-> {}]}
    /\ UNCHANGED <<tick, base, boots, state, dl, opened, span, ballots, revealed, counted, cast, tallies, accepted, fails>>

\* GovernanceEngine.onTickClosed: reads the reveals, then writes 'tallied'.
TallyStart(p, v) ==
    /\ Free /\ state[p] = "open" /\ Due(p)
    /\ \A o \in ops : ~(o.k = "tally" /\ o.p = p /\ Locked)
    /\ LET o == [k |-> "tally", p |-> p, v |-> v, snap |-> revealed[p], had |-> ballots[p]] IN
         /\ o \notin ops
         /\ ops' = ops \cup {o}
    /\ UNCHANGED <<tick, base, boots, state, dl, opened, span, ballots, revealed, counted, cast, tallies, accepted, fails>>

Write(o) ==
    /\ o \in ops
    /\ ops' = ops \ {o}
    /\ CASE o.k = "commit" ->
              /\ ballots' = [ballots EXCEPT ![o.p] = @ \cup {o.v}]
              /\ accepted' = accepted \cup {<<o.p, o.v>>}
              /\ UNCHANGED <<state, revealed, counted, cast, tallies>>
         [] o.k = "reveal" ->
              /\ revealed' = [revealed EXCEPT ![o.p] = @ \cup {o.v}]
              /\ UNCHANGED <<state, ballots, counted, cast, tallies, accepted>>
         [] o.k = "tally" ->
              /\ state' = [state EXCEPT ![o.p] = "tallied"]
              /\ counted' = [counted EXCEPT ![o.p] = o.snap]
              /\ cast' = [cast EXCEPT ![o.p] = o.had]
              /\ tallies' = [tallies EXCEPT ![o.p] = @ + 1]
              /\ UNCHANGED <<ballots, revealed, accepted>>
    /\ UNCHANGED <<tick, base, boots, dl, opened, span, fails>>

\* The database refuses or drops one write: nothing changes, the lock is released.
Fail(o) ==
    /\ o \in ops /\ fails < 2
    /\ ops' = ops \ {o}
    /\ fails' = fails + 1
    /\ UNCHANGED <<tick, base, boots, state, dl, opened, span, ballots, revealed, counted, cast, tallies, accepted>>

Tick ==
    /\ Life < MaxLife
    /\ tick' = tick + 1
    /\ UNCHANGED <<base, boots, state, dl, opened, span, ballots, revealed, counted, cast, tallies, ops, accepted, fails>>

\* The process stops: operations in flight are lost, the tables stay, the clock starts at 0.
Restart ==
    /\ boots < MaxBoots
    /\ base' = base + tick /\ tick' = 0 /\ boots' = boots + 1
    /\ ops' = {}
    /\ UNCHANGED <<state, dl, opened, span, ballots, revealed, counted, cast, tallies, accepted, fails>>

AnyVoter == CHOOSE v \in Voters : TRUE

Next ==
    \/ Tick \/ Restart
    \/ \E p \in Props, d \in Spans : Open(p, d)
    \/ \E p \in Props, v \in Voters : CommitStart(p, v) \/ RevealStart(p, v)
    \/ \E p \in Props : TallyStart(p, AnyVoter)
    \* without the lock a second sweep may run over the same proposal
    \/ (~Locked /\ \E p \in Props, v \in Voters : TallyStart(p, v))
    \/ \E o \in ops : Write(o) \/ Fail(o)

\* The clock keeps ticking, the sweep keeps running, and a started write finishes (or fails,
\* which can happen only twice).
Fairness ==
    /\ WF_vars(Tick)
    /\ \A p \in Props : SF_vars(TallyStart(p, AnyVoter))
    /\ WF_vars(\E o \in ops : Write(o))

Spec == Init /\ [][Next]_vars /\ Fairness

\* P-VOTEKEEP-01
Kept == \A a \in accepted : state[a[1]] # "none" /\ a[2] \in ballots[a[1]]
\* P-VOTEKEEP-02
DeadlineStable == \A p \in Props : state[p] # "none" => dl[p] = opened[p] + span[p]
NotEarly == \A p \in Props :
    (\E o \in ops : o.k = "tally" /\ o.p = p) => Life > opened[p] + span[p]
\* never late: once the span and the reveal window have run (in lifetime ticks), it is due
OnTime == \A p \in Props :
    (state[p] = "open" /\ Life > opened[p] + span[p] + Window) => Due(p)
\* an open proposal is tallied, unless the model's clock has run out first
EventuallyTallied == \A p \in Props :
    (state[p] = "open") ~> (state[p] = "tallied" \/ Life = MaxLife)
\* P-VOTEKEEP-03
TalliedOnce == \A p \in Props : tallies[p] <= 1
CountedAll == \A p \in Props :
    state[p] = "tallied" => counted[p] = revealed[p] /\ cast[p] = ballots[p]
\* P-VOTEKEEP-04: a failure never closes a proposal
OnlyTallyCloses == \A p \in Props : (state[p] = "tallied") <=> tallies[p] > 0
=============================================================================
