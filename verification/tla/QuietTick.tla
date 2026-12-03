----------------------------- MODULE QuietTick -----------------------------
(* A local Nous's own clock and quiet tick in the Rust Brain (port piece P4L step 1, D-MIND-10).
   brain-rs/src/clock.rs          next_due, load_state, save_text
   brain-rs/server/src/clock.rs   run (look, save, deliver, wait)
   brain-rs/server/src/tick.rs    Brain::tick (the guard), run_due_task, fire_due_reminders, synopsis
   The wall clock moves on, stands still or is set back; the Brain may restart at any time
   (clock.json and the task queue survive it; reminders and the synopsis cadence do not, as in
   Python); a second tick may arrive while one runs. Period = 1 time unit.
   P-QUIETTICK-01: delivered ticks strictly increase; one per look; the number is saved first.
   P-QUIETTICK-02: one tick at a time.
   P-QUIETTICK-04: a task runs once, the first in order, only when due; a reminder fires once.
   P-QUIETTICK-05: synopses at least SynEvery ticks apart within a process life. *)
EXTENDS Integers, Sequences, FiniteSets

CONSTANTS MaxWall, MaxEvents, SynEvery

\* Three tasks: due at ticks 1, 1 and 2, with priorities 0, 1 and 0 (a tie on the due tick).
TaskDue == <<1, 1, 2>>
TaskPrio == <<0, 1, 0>>

Tasks == DOMAIN TaskDue
None == -1

VARIABLES wall, saved, delivered, inFlight, status, remind, fired, lastSyn, synTicks, ranThisTick, events,
          bodies,   \* tick bodies running now
          offset    \* tick minus wall time at the first tick (ghost)

vars == <<wall, saved, delivered, inFlight, status, remind, fired, lastSyn, synTicks, ranThisTick, events, bodies, offset>>

Init ==
    /\ wall = 0
    /\ saved = [tick |-> None, at |-> 0]        \* None = no clock.json yet
    /\ delivered = <<>>
    /\ inFlight = None
    /\ status = [t \in Tasks |-> "pending"]
    /\ remind = [t \in Tasks |-> None]          \* the due tick of the reminder task t set
    /\ fired = [t \in Tasks |-> 0]              \* times that reminder fired
    /\ lastSyn = -10000
    /\ synTicks = <<>>                          \* synopsis ticks of this process life
    /\ ranThisTick = 0
    /\ events = 0
    /\ bodies = 0
    /\ offset = None

Busy == events < MaxEvents
Tick == events' = events + 1

\* next_due: the tick to deliver now, or None.
NextDue == IF saved.tick = None THEN 1
           ELSE IF wall < saved.at THEN None
           ELSE IF saved.tick + (wall - saved.at) > saved.tick THEN saved.tick + (wall - saved.at) ELSE None

Wall == Busy /\ Tick /\ \E d \in {-1, 0, 1, 2} :
            /\ wall + d \in 0..MaxWall
            /\ wall' = wall + d
            /\ UNCHANGED <<saved, delivered, inFlight, status, remind, fired, lastSyn, synTicks, ranThisTick, bodies, offset>>

\* A look that finds a tick due: its number is saved, then the tick starts (unless one is running).
Look == /\ Busy /\ Tick
        /\ NextDue # None
        /\ saved' = [tick |-> NextDue, at |-> wall]
        /\ offset' = IF offset = None THEN NextDue - wall ELSE offset
        /\ IF inFlight = None
           THEN /\ inFlight' = NextDue /\ delivered' = Append(delivered, NextDue) /\ ranThisTick' = 0
                /\ bodies' = bodies + 1
           ELSE UNCHANGED <<inFlight, delivered, ranThisTick, bodies>>   \* skipped: never queued
        /\ UNCHANGED <<wall, status, remind, fired, lastSyn, synTicks>>

\* Due tasks in run order: highest priority, then earliest due, then first queued (the lowest id).
Due(t) == {k \in Tasks : status[k] = "pending" /\ TaskDue[k] <= t}
First(t) == CHOOSE k \in Due(t) : \A j \in Due(t) :
              \/ TaskPrio[k] > TaskPrio[j]
              \/ (TaskPrio[k] = TaskPrio[j] /\ TaskDue[k] < TaskDue[j])
              \/ (TaskPrio[k] = TaskPrio[j] /\ TaskDue[k] = TaskDue[j] /\ k <= j)

\* The tick body, as one step: at most one task, then reminders, then the synopsis cadence.
Body == /\ inFlight # None
        /\ LET t == inFlight IN
           /\ IF Due(t) # {}
              THEN LET k == First(t) IN
                   \E outcome \in {"done", "failed"} :
                     /\ status' = [status EXCEPT ![k] = outcome]
                     /\ remind' = IF outcome = "done" THEN [remind EXCEPT ![k] = t + 1] ELSE remind
                     /\ ranThisTick' = 1
              ELSE UNCHANGED <<status, remind, ranThisTick>>
           /\ fired' = [r \in Tasks |-> IF remind[r] # None /\ fired[r] = 0 /\ t >= remind[r] THEN 1 ELSE fired[r]]
           /\ IF t - lastSyn >= SynEvery
              THEN lastSyn' = t /\ synTicks' = Append(synTicks, t)
              ELSE UNCHANGED <<lastSyn, synTicks>>
           /\ inFlight' = None
           /\ bodies' = bodies - 1
        /\ UNCHANGED <<wall, saved, delivered, events, offset>>

\* The Brain stops and starts again: clock.json and the task queue stay; the rest is new.
Restart == /\ Busy /\ Tick /\ inFlight = None
           /\ remind' = [t \in Tasks |-> None] /\ lastSyn' = -10000 /\ synTicks' = <<>>
           /\ UNCHANGED <<wall, saved, delivered, inFlight, status, fired, ranThisTick, bodies, offset>>

Next == Wall \/ Look \/ Body \/ Restart
Spec == Init /\ [][Next]_vars

TypeOK == /\ wall \in 0..MaxWall /\ events \in 0..MaxEvents
          /\ status \in [Tasks -> {"pending", "done", "failed"}]
          /\ fired \in [Tasks -> 0..1]

\* P-QUIETTICK-01: delivered ticks strictly increase; the saved number is never below a delivered one.
Increasing == /\ \A i \in 1..(Len(delivered) - 1) : delivered[i] < delivered[i + 1]
              /\ Len(delivered) > 0 => saved.tick >= delivered[Len(delivered)]
\* P-QUIETTICK-01: ticks are periods of wall time: missed ones are skipped, never replayed one by one.
TicksFollowWallTime == saved.tick # None => saved.tick - saved.at = offset
\* P-QUIETTICK-02: at most one tick body runs; it is the last tick delivered.
OneAtATime == /\ bodies <= 1
              /\ inFlight # None => (Len(delivered) > 0 /\ inFlight = delivered[Len(delivered)])
\* P-QUIETTICK-04: at most one task per tick; a task never runs before it is due.
OneTaskPerTick == ranThisTick <= 1
NeverEarly == \A k \in Tasks : status[k] # "pending" => \E i \in 1..Len(delivered) : delivered[i] >= TaskDue[k]
\* P-QUIETTICK-05: synopses of one process life at least SynEvery ticks apart.
SynopsisSpacing == \A i \in 1..(Len(synTicks) - 1) : synTicks[i + 1] - synTicks[i] >= SynEvery

\* P-QUIETTICK-04, over time: a finished task stays finished; a reminder never fires twice.
TasksFinishOnce == [][\A k \in Tasks : status[k] # "pending" => status'[k] = status[k]]_vars
RemindersOnce == [][\A k \in Tasks : fired'[k] >= fired[k]]_vars
=============================================================================
