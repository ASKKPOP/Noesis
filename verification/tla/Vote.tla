------------------------------- MODULE Vote -------------------------------
(* The times of a Polis vote and the two sides of it (D-VOTE-01, operator 2026-12-05):
   ballots are cast up to the deadline tick, revealed in the window after it, then tallied.
   grid/src/governance/{vote-phase,ballot-box,engine}.ts,
   brain/src/noesis_brain/governance/state.py and rpc/handler.py (_run_reveal_cycle).

   Grid actions: Open (openProposal), Cast (commitBallot), Reveal (revealBallot, any door),
   Tick (the Grid clock, then GovernanceEngine.onTickClosed in the same step).
   Brain actions: Decide (build_commit_action: the ballot is saved before it is sent),
   Look (read the held ballots, then the proposal list), Act (one held ballot from that look),
   Restart (the process dies; only the ballot file survives).

   Cast and Reveal carry a claimedTick / claimedVoter, standing for whatever the Brain's
   action says: the code reads neither (P-NOUSVOTE-01..03).
   Assumed, as the in-memory store gives it: each Grid action is atomic.
   P-VOTE-01..06, P-NOUSVOTE-02, P-NOUSVOTE-03. *)
EXTENDS Integers, FiniteSets

\* Bounds: proposals p1..pNP (pk's deadline is tick k), NV voters, a reveal window of W ticks,
\* the clock 0..MaxTick. Proposals in Poison throw whenever the engine tries to tally them.
\* Voters in Brains run the reveal cycle; the others only reveal through another door.
CONSTANTS NP, NV, W, MaxTick, Poison, Brains

Props == 1..NP
Voters == 1..NV
Ticks == 0..MaxTick
NONE == -1
Deadline(p) == p
ASSUME MaxTick > NP + W + 1 /\ Poison \subseteq Props /\ Brains \subseteq Voters

VARIABLES clock, opened, castAt, revealAt, talliedAt, counted, intends, disk, look
vars == <<clock, opened, castAt, revealAt, talliedAt, counted, intends, disk, look>>

NoLook == [on |-> FALSE, held |-> {}, st |-> [p \in Props |-> "gone"]]

Init == /\ clock = 0
        /\ opened = {}
        /\ castAt = [p \in Props |-> [v \in Voters |-> NONE]]
        /\ revealAt = [p \in Props |-> [v \in Voters |-> NONE]]
        /\ talliedAt = [p \in Props |-> NONE]
        /\ counted = [p \in Props |-> {}]
        /\ intends = {}
        /\ disk = [v \in Voters |-> {}]
        /\ look = [v \in Voters |-> NoLook]

Phase(t, p) == IF t <= Deadline(p) THEN "voting" ELSE IF t <= Deadline(p) + W THEN "reveal" ELSE "closed"
Tallied(p) == talliedAt[p] # NONE
Listed(p) == IF p \in opened /\ ~Tallied(p)
             THEN (IF Phase(clock, p) = "voting" THEN "open" ELSE "reveal")
             ELSE "gone"

CanCast(p, v) == p \in opened /\ ~Tallied(p) /\ castAt[p][v] = NONE /\ Phase(clock, p) = "voting"
CanReveal(p, v) == /\ p \in opened /\ ~Tallied(p) /\ castAt[p][v] # NONE
                   /\ revealAt[p][v] = NONE /\ Phase(clock, p) = "reveal"

Open(p) == /\ p \notin opened /\ clock < Deadline(p)
           /\ opened' = opened \cup {p}
           /\ UNCHANGED <<clock, castAt, revealAt, talliedAt, counted, intends, disk, look>>

\* The Brain makes a ballot and saves it; sending it is Cast, which may never happen.
Decide(v, p) == /\ Listed(p) = "open" /\ p \notin disk[v] /\ castAt[p][v] = NONE
                /\ disk' = [disk EXCEPT ![v] = @ \cup {p}]
                /\ intends' = intends \cup {<<p, v>>}
                /\ UNCHANGED <<clock, opened, castAt, revealAt, talliedAt, counted, look>>

Cast(p, v, claimedVoter, claimedTick) ==
    /\ <<p, v>> \in intends /\ CanCast(p, v)
    /\ castAt' = [castAt EXCEPT ![p][v] = clock]
    /\ UNCHANGED <<clock, opened, revealAt, talliedAt, counted, intends, disk, look>>

\* A reveal through another door (a chat tool): the Brain's file is not touched.
Reveal(p, v, claimedTick) ==
    /\ CanReveal(p, v)
    /\ revealAt' = [revealAt EXCEPT ![p][v] = clock]
    /\ UNCHANGED <<clock, opened, castAt, talliedAt, counted, intends, disk, look>>

\* What is held is read before the list, so a ballot made after is not judged by an older list.
Look(v) == /\ v \in Brains /\ ~look[v].on /\ disk[v] # {}
           /\ look' = [look EXCEPT ![v] = [on |-> TRUE, held |-> disk[v], st |-> [p \in Props |-> Listed(p)]]]
           /\ UNCHANGED <<clock, opened, castAt, revealAt, talliedAt, counted, intends, disk>>

Done_(v, p) == [look EXCEPT ![v] = IF @.held = {p} THEN NoLook ELSE [@ EXCEPT !.held = @ \ {p}]]

\* One held ballot. Gone from the list: forget. Listed "reveal": post it; the Grid takes it, or
\* says it already has it (409), or refuses or is not reached -- then the ballot is kept.
Act(v, p) ==
    /\ look[v].on /\ p \in look[v].held
    /\ look' = Done_(v, p)
    /\ \/ /\ look[v].st[p] = "gone"
          /\ disk' = [disk EXCEPT ![v] = @ \ {p}]
          /\ UNCHANGED revealAt
       \/ /\ look[v].st[p] = "reveal" /\ CanReveal(p, v)
          /\ revealAt' = [revealAt EXCEPT ![p][v] = clock]
          /\ disk' = [disk EXCEPT ![v] = @ \ {p}]
       \/ /\ look[v].st[p] = "reveal" /\ revealAt[p][v] # NONE /\ ~Tallied(p)
          /\ disk' = [disk EXCEPT ![v] = @ \ {p}]
          /\ UNCHANGED revealAt
       \/ /\ look[v].st[p] # "gone"          \* not time yet, or the post failed
          /\ UNCHANGED <<disk, revealAt>>
    /\ UNCHANGED <<clock, opened, castAt, talliedAt, counted, intends>>

Restart(v) == /\ look[v].on
              /\ look' = [look EXCEPT ![v] = NoLook]
              /\ UNCHANGED <<clock, opened, castAt, revealAt, talliedAt, counted, intends, disk>>

AllRevealed(p) == \A v \in Voters : castAt[p][v] # NONE => revealAt[p][v] # NONE
Due(t, p) == /\ p \in opened /\ ~Tallied(p)
             /\ (Phase(t, p) = "closed" \/ (Phase(t, p) = "reveal" /\ AllRevealed(p)))

\* The engine's loop catches each proposal's failure, so a poisoned one stays open and the
\* others are tallied.
Tick == /\ clock < MaxTick
        /\ clock' = clock + 1
        /\ talliedAt' = [p \in Props |-> IF Due(clock + 1, p) /\ p \notin Poison THEN clock + 1 ELSE talliedAt[p]]
        /\ counted' = [p \in Props |-> IF Due(clock + 1, p) /\ p \notin Poison
                                       THEN {v \in Voters : revealAt[p][v] # NONE} ELSE counted[p]]
        /\ UNCHANGED <<opened, castAt, revealAt, intends, disk, look>>

Done == clock = MaxTick /\ UNCHANGED vars

Next == \/ Tick \/ Done
        \/ \E p \in Props : Open(p)
        \/ \E v \in Voters : Look(v) \/ Restart(v)
        \/ \E p \in Props, v \in Voters :
              \/ Decide(v, p) \/ Act(v, p)
              \/ \E cv \in Voters, ct \in {0, MaxTick} : Cast(p, v, cv, ct)
              \/ \E ct \in {0, MaxTick} : Reveal(p, v, ct)

Spec == Init /\ [][Next]_vars /\ WF_vars(Tick)

----------------------------------------------------------------------------
TypeOK == /\ clock \in Ticks /\ opened \subseteq Props
          /\ \A p \in Props : /\ talliedAt[p] \in Ticks \cup {NONE} /\ counted[p] \subseteq Voters
                              /\ \A v \in Voters : /\ castAt[p][v] \in Ticks \cup {NONE}
                                                   /\ revealAt[p][v] \in Ticks \cup {NONE}
          /\ \A v \in Voters : disk[v] \subseteq Props /\ look[v].held \subseteq Props

\* P-VOTE-01: every ballot was cast by the deadline and every reveal came after it, so no choice
\* was public while another ballot could still be cast.
NoChoiceWhileVoting ==
    \A p \in Props, v \in Voters :
        /\ castAt[p][v] # NONE => castAt[p][v] <= Deadline(p)
        /\ revealAt[p][v] # NONE => revealAt[p][v] > Deadline(p)

\* P-VOTE-02: a reveal is of a ballot that was cast, inside the window, on a proposal not tallied.
RevealInWindow ==
    \A p \in Props, v \in Voters : revealAt[p][v] # NONE =>
        /\ castAt[p][v] # NONE
        /\ revealAt[p][v] <= Deadline(p) + W
        /\ Tallied(p) => revealAt[p][v] < talliedAt[p]

\* P-VOTE-03: tallied only after the deadline, and only once the window has passed or every cast
\* ballot is revealed; the count is exactly the revealed ballots.
TallyWhenDue ==
    \A p \in Props : Tallied(p) =>
        /\ talliedAt[p] > Deadline(p)
        /\ talliedAt[p] > Deadline(p) + W \/ AllRevealed(p)
        /\ counted[p] = {v \in Voters : revealAt[p][v] # NONE}
        /\ \A v \in Voters : castAt[p][v] # NONE => castAt[p][v] < talliedAt[p]

\* P-VOTE-05: a ballot the Brain made and the Grid can still use is still in the Brain's file.
BallotHeld ==
    \A p \in Props, v \in Voters :
        (<<p, v>> \in intends /\ p \in opened /\ ~Tallied(p) /\ revealAt[p][v] = NONE) => p \in disk[v]

\* P-NOUSVOTE-02: a ballot on the Grid is one the Nous itself made.
OwnBallot == \A p \in Props, v \in Voters : castAt[p][v] # NONE => <<p, v>> \in intends

\* P-VOTE-02 / P-VOTE-03: once recorded, never rewritten (a second reveal or tally changes nothing).
Once == [][ /\ \A p \in Props : Tallied(p) => (talliedAt'[p] = talliedAt[p] /\ counted'[p] = counted[p]
                                           /\ castAt'[p] = castAt[p] /\ revealAt'[p] = revealAt[p])
            /\ \A p \in Props, v \in Voters :
                  /\ castAt[p][v] # NONE => castAt'[p][v] = castAt[p][v]
                  /\ revealAt[p][v] # NONE => revealAt'[p][v] = revealAt[p][v] ]_vars

\* P-VOTE-04 / P-VOTE-06: every proposal that can be tallied is, whatever the others do.
EventuallyTallied == \A p \in Props \ Poison : (p \in opened) ~> Tallied(p)
============================================================================
