----------------------------- MODULE GridTick ------------------------------
(* A Rust Brain on a Grid is ticked by the Grid's clock (port piece P4 PR 1, 2026-12-05).
   brain-rs/src/clock.rs        follow_step
   brain-rs/server/src/grid.rs  follow_once, spawn_loops
   brain-rs/server/src/tick.rs  Brain::tick, post_tick, reset_tick_markers
   The Grid's clock advances or restarts (back to 0) at any moment; the Brain looks whenever it
   likes, and a look that fails changes nothing (a stutter). A delivered tick runs the body, one
   cycle with a cooldown stands for every cycle marker, and the tick's batch is posted once,
   in the background, whether or not the post succeeds.
   P-GRIDTICK-01: only a reported number, at most once within one count.
   P-GRIDTICK-02: no tick not looked at is delivered; while the clock is readable it is reached.
   P-GRIDTICK-03: after a seen restart no cycle waits for the old count.
   P-GRIDTICK-04: one batch per delivered tick, sent once, never again.
   P-GRIDTICK-05: on a Grid no mind step starts. *)
EXTENDS Integers

CONSTANTS MaxTick, MaxRestarts, Cool, OnGrid

VARIABLES grid,        \* the Grid's tick
          restarts,    \* how often the Grid has restarted
          last,        \* the last tick delivered, -1 before any
          count,       \* restarts the Brain has seen
          mark,        \* a cycle's marker, Fresh when it has not run in this count
          delivered,   \* <<count, tick>> delivered
          bad,         \* a delivery that broke 01 or 02
          waited,      \* the first delivery after a seen restart did not run the cycle
          pending,     \* batches not yet sent
          sent,        \* how often each batch was sent
          steps        \* mind steps started

vars == <<grid, restarts, last, count, mark, delivered, bad, waited, pending, sent, steps>>

Fresh == -100
Ticks == 0..MaxTick
Keys == (0..MaxRestarts) \X Ticks

Init == /\ grid = 0 /\ restarts = 0 /\ last = -1 /\ count = 0 /\ mark = Fresh
        /\ delivered = {} /\ bad = FALSE /\ waited = FALSE /\ pending = {}
        /\ sent = [k \in Keys |-> 0] /\ steps = 0

Advance == grid < MaxTick /\ grid' = grid + 1
           /\ UNCHANGED <<restarts, last, count, mark, delivered, bad, waited, pending, sent, steps>>

Restart == restarts < MaxRestarts /\ grid' = 0 /\ restarts' = restarts + 1
           /\ UNCHANGED <<last, count, mark, delivered, bad, waited, pending, sent, steps>>

\* A look that reads a tick other than the last one delivered.
Look ==
    /\ grid # last
    /\ LET back == last # -1 /\ grid < last
           seen == IF back THEN count + 1 ELSE count
           m == IF back THEN Fresh ELSE mark
           ran == m = Fresh \/ grid - m >= Cool
           key == <<seen, grid>>
       IN /\ count' = seen
          /\ last' = grid
          /\ mark' = IF ran THEN grid ELSE m
          /\ waited' = (waited \/ (back /\ ~ran))
          /\ bad' = (bad \/ key \in delivered \/ (~back /\ grid <= last))
          /\ delivered' = delivered \cup {key}
          /\ pending' = pending \cup {key}
    /\ UNCHANGED <<grid, restarts, sent, steps>>

\* The batch is sent once; a refusal or a lost request does not bring it back.
Post == \E k \in pending :
    /\ pending' = pending \ {k}
    /\ sent' = [sent EXCEPT ![k] = @ + 1]
    /\ UNCHANGED <<grid, restarts, last, count, mark, delivered, bad, waited, steps>>

\* Off a Grid a delivered tick may start a mind step; on a Grid this action is never enabled.
MindStep == ~OnGrid /\ delivered # {} /\ steps < 1 /\ steps' = steps + 1
            /\ UNCHANGED <<grid, restarts, last, count, mark, delivered, bad, waited, pending, sent>>

Next == Advance \/ Restart \/ Look \/ Post \/ MindStep

Spec == Init /\ [][Next]_vars /\ WF_vars(Look) /\ WF_vars(Post)

TypeOK == /\ grid \in Ticks /\ last \in -1..MaxTick /\ count \in 0..MaxRestarts
          /\ mark \in Ticks \cup {Fresh} /\ delivered \subseteq Keys /\ pending \subseteq Keys
OnlyOnceAndForward == ~bad
SeenNoMoreThanHappened == count <= restarts
NoMarkerAhead == mark = Fresh \/ mark <= last
NoWaitAfterRestart == ~waited
OneBatch == \A k \in Keys : IF k \in delivered
                            THEN sent[k] + (IF k \in pending THEN 1 ELSE 0) = 1
                            ELSE sent[k] = 0 /\ k \notin pending
NoMindStep == OnGrid => steps = 0

\* The clock stops moving sooner or later in this bounded model; the Brain then reaches it
\* and every batch is sent.
Reaches == <>[](last = grid)
AllSent == <>[](pending = {})
=============================================================================
