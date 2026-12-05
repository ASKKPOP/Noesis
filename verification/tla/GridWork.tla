------------------------------ MODULE GridWork ------------------------------
(* The work cycle of a Brain on a Grid (port piece P4 PR 6b, 2026-12-05), both Brains.
   brain/src/noesis_brain/work_cycle.py, rpc/handler.py   run, forget_waits, _should_run_work_cycle
   brain-rs/server/src/work.rs                            work_due, work_cycle, Waits::forget
   A tick starts a cycle only when none runs and Cooldown ticks passed. The cycle takes the Works
   one by one: it skips one it is waiting on, else the step is applied or comes to nothing, and then
   the Work is left alone for Retry ticks. The Grid may restart at any moment, also while a cycle
   runs, and counts from 0 again.
   P-NOUSWORK-04: at most one cycle at a time, and no wait reaches further than Retry ticks past
   the Grid's count: none of an older count survives.
   The write on the version read (P-NOUSWORK-03) is the Read-then-write actor of Work.tla. *)
EXTENDS Integers, FiniteSets

CONSTANTS Works, MaxTick, Cooldown, Retry

None == -1

VARIABLES tick, marker,
          running,  \* how many cycles run
          queue,    \* the Works the cycle has still to look at
          at,       \* the tick the cycle started on
          epoch,    \* which count of the Grid's clock
          mine,     \* the epoch the running cycle started in
          wait      \* per Work: the tick before which it is left alone, or None

vars == <<tick, marker, running, queue, at, epoch, mine, wait>>

Init == /\ tick = 0 /\ marker = None /\ running = 0 /\ queue = {} /\ at = 0
        /\ epoch = 0 /\ mine = 0 /\ wait = [w \in Works |-> None]

Due == marker = None \/ tick - marker >= Cooldown

Tick == /\ tick < MaxTick /\ tick' = tick + 1
        /\ UNCHANGED <<marker, running, queue, at, epoch, mine, wait>>

Starts == /\ running = 0 /\ Due /\ running' = running + 1 /\ marker' = tick /\ at' = tick
          /\ mine' = epoch /\ queue' = Works
          /\ UNCHANGED <<tick, epoch, wait>>

\* The Work is waited on: left out.
Skips(w) == /\ w \in queue /\ wait[w] > at /\ queue' = queue \ {w}
            /\ UNCHANGED <<tick, marker, running, at, epoch, mine, wait>>

Applied(w) == /\ w \in queue /\ wait[w] <= at /\ queue' = queue \ {w}
              /\ wait' = [wait EXCEPT ![w] = None]
              /\ UNCHANGED <<tick, marker, running, at, epoch, mine>>

\* No answer, or a refused write.
Failed(w) == /\ w \in queue /\ wait[w] <= at /\ queue' = queue \ {w}
             /\ wait' = IF mine = epoch THEN [wait EXCEPT ![w] = at + Retry] ELSE wait
             /\ UNCHANGED <<tick, marker, running, at, epoch, mine>>

Ends == /\ running > 0 /\ queue = {} /\ running' = running - 1
        /\ UNCHANGED <<tick, marker, queue, at, epoch, mine, wait>>

Restart == /\ epoch < 2 /\ epoch' = epoch + 1 /\ tick' = 0 /\ marker' = None
           /\ wait' = [w \in Works |-> None]
           /\ UNCHANGED <<running, queue, at, mine>>

Next == Tick \/ Starts \/ (\E w \in Works : Skips(w) \/ Applied(w) \/ Failed(w)) \/ Ends \/ Restart

Spec == Init /\ [][Next]_vars /\ WF_vars(\E w \in Works : Skips(w) \/ Applied(w) \/ Failed(w)) /\ WF_vars(Ends)

TypeOK == /\ tick \in 0..MaxTick /\ running \in 0..2 /\ queue \subseteq Works
          /\ wait \in [Works -> {None} \cup 0..(MaxTick + Retry)]
OneAtATime == running <= 1
NoOldWait == \A w \in Works : wait[w] <= tick + Retry

CycleEnds == (running > 0) ~> (running = 0)
=============================================================================
