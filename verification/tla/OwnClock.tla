------------------------------ MODULE OwnClock ------------------------------
(* A Nous's own clock (2026-12-02). docs/superpowers/specs/2026-12-02-nous-own-clock-design.md
   brain/src/noesis_brain/own_clock.py      next_due, run_own_clock, clock.json
   brain/src/noesis_brain/__main__.py       BrainApp._start_own_clock (chosen once, at start)
   brain/src/noesis_brain/rpc/handler.py    use_own_clock, on_tick refusal, _mind_can_step

   One Brain process at a time; it may be restarted (the clock file survives). At start the
   Brain is switched on or off and joined to a Grid or not. The wall clock moves forward and may
   be set back. Outside ticks (socket bridge, firehose, follower) may arrive at any time.
   A planner/decision step, once started, finishes some time later (a slow model). Period = 1.

   P-OWNCLOCK-01 one clock per process; P-OWNCLOCK-02 tick numbers strictly increase across
   restarts; P-OWNCLOCK-03 one look delivers at most one tick (a gap is skipped, not replayed);
   P-OWNCLOCK-04 at most one mind step in flight; P-OWNCLOCK-05 nothing posted to a Grid on the
   own clock; P-OWNCLOCK-06 with a goal, the own clock eventually starts a mind step. *)
EXTENDS Naturals, FiniteSets

CONSTANTS MaxWall, MaxRestarts, MaxBack

VARIABLES
    started,     \* a Brain process is running
    source,      \* "none" (not started) | "own" | "external" — fixed at start
    wired,       \* this process is joined to a Grid
    goal,        \* the Nous has a goal
    wall,        \* the wall clock, in periods
    backs,       \* how often the wall clock was set back (bound)
    stored,      \* clock.json: [tick |-> n, at |-> w], tick 0 = no file
    lastTick,    \* highest tick ever delivered (survives restarts, like the file)
    mono,        \* every delivered tick was above lastTick when delivered
    looks,       \* own-clock looks that delivered
    deliveries,  \* ticks delivered by the own clock
    mindSources, \* sources whose ticks reached the mind in this process
    inflight,    \* planner/decision steps running
    steps,       \* 1 once a mind step has started in this process
    posted,      \* something was posted to a Grid in a process on the own clock
    restarts

vars == <<started, source, wired, goal, wall, backs, stored, lastTick, mono, looks,
          deliveries, mindSources, inflight, steps, posted, restarts>>

TypeOK ==
    /\ started \in BOOLEAN /\ wired \in BOOLEAN /\ goal \in BOOLEAN
    /\ source \in {"none", "own", "external"}
    /\ wall \in 0..MaxWall /\ backs \in 0..MaxBack
    /\ stored.tick \in Nat /\ stored.at \in 0..MaxWall
    /\ inflight \in 0..2 /\ steps \in 0..1 /\ restarts \in 0..MaxRestarts

Init ==
    /\ started = FALSE /\ source = "none" /\ wired = FALSE /\ goal = FALSE
    /\ wall = 0 /\ backs = 0 /\ stored = [tick |-> 0, at |-> 0] /\ lastTick = 0 /\ mono = TRUE
    /\ looks = 0 /\ deliveries = 0 /\ mindSources = {} /\ inflight = 0 /\ steps = 0
    /\ posted = FALSE /\ restarts = 0

\* BrainApp.start: the clock is chosen once (use_own_clock refuses when joined).
Start == ~started /\ \E sw, wi, g \in BOOLEAN :
    /\ started' = TRUE /\ wired' = wi /\ goal' = g
    /\ source' = (IF sw /\ ~wi THEN "own" ELSE "external")
    /\ mindSources' = {} /\ inflight' = 0 /\ steps' = 0
    /\ UNCHANGED <<wall, backs, stored, lastTick, mono, looks, deliveries, posted, restarts>>

Restart == started /\ restarts < MaxRestarts
    /\ started' = FALSE /\ source' = "none" /\ restarts' = restarts + 1 /\ inflight' = 0
    /\ UNCHANGED <<wired, goal, wall, backs, stored, lastTick, mono, looks, deliveries,
                   mindSources, steps, posted>>

Forward == wall < MaxWall /\ wall' = wall + 1 /\ UNCHANGED <<started, source, wired, goal, backs,
    stored, lastTick, mono, looks, deliveries, mindSources, inflight, steps, posted, restarts>>

Back == wall > 0 /\ backs < MaxBack /\ wall' = wall - 1 /\ backs' = backs + 1
    /\ UNCHANGED <<started, source, wired, goal, stored, lastTick, mono, looks, deliveries,
                   mindSources, inflight, steps, posted, restarts>>

\* own_clock.next_due with period 1: first tick 1; else stored.tick + (wall - stored.at) if above.
Due == IF stored.tick = 0 THEN 1
       ELSE IF wall < stored.at THEN 0
       ELSE stored.tick + (wall - stored.at)

\* _mind_can_step + dispatch: a step starts only when none is running.
StartStep(src) == IF goal /\ inflight = 0 /\ (src = "own" \/ wired)
                  THEN inflight' = inflight + 1 /\ steps' = 1
                  ELSE UNCHANGED <<inflight, steps>>

\* One look of run_own_clock that delivers: saves the tick, then hands it to the mind.
OwnLook == started /\ source = "own" /\ Due > stored.tick
    /\ stored' = [tick |-> Due, at |-> wall]
    /\ mono' = (mono /\ Due > lastTick)
    /\ lastTick' = (IF Due > lastTick THEN Due ELSE lastTick)
    /\ looks' = looks + 1 /\ deliveries' = deliveries + 1
    /\ mindSources' = mindSources \cup {"own"}
    /\ StartStep("own")
    /\ UNCHANGED <<started, source, wired, goal, wall, backs, posted, restarts>>

\* A tick from outside: reaches the mind only when the Brain does not keep its own clock.
OutsideTick == started
    /\ mindSources' = (IF source = "external" THEN mindSources \cup {"external"} ELSE mindSources)
    /\ (IF source = "external" THEN StartStep("external") ELSE UNCHANGED <<inflight, steps>>)
    /\ UNCHANGED <<started, source, wired, goal, wall, backs, stored, lastTick, mono, looks,
                   deliveries, posted, restarts>>

StepDone == inflight > 0 /\ inflight' = inflight - 1
    /\ UNCHANGED <<started, source, wired, goal, wall, backs, stored, lastTick, mono, looks,
                   deliveries, mindSources, steps, posted, restarts>>

\* A post to the Grid exists only on a wire client.
Post == started /\ wired
    /\ posted' = (posted \/ source = "own")
    /\ UNCHANGED <<started, source, wired, goal, wall, backs, stored, lastTick, mono, looks,
                   deliveries, mindSources, inflight, steps, restarts>>

Next == Start \/ Restart \/ Forward \/ Back \/ OwnLook \/ OutsideTick \/ StepDone \/ Post

Spec == Init /\ [][Next]_vars /\ WF_vars(Start) /\ WF_vars(Forward) /\ WF_vars(OwnLook)
        /\ WF_vars(StepDone)

\* P-OWNCLOCK-01
OneClock == Cardinality(mindSources) <= 1 /\ (source = "own" => mindSources \subseteq {"own"})
\* P-OWNCLOCK-02
Monotone == mono /\ stored.tick = lastTick
\* P-OWNCLOCK-03
NoReplay == deliveries <= looks
\* P-OWNCLOCK-04
OneStep == inflight <= 1
\* P-OWNCLOCK-05
SilentOffGrid == ~posted
\* P-OWNCLOCK-06: on the own clock with a goal, a mind step eventually starts (or the
\* process ends, or the bounded wall clock has run out).
Lively == [](source = "own" /\ goal /\ stored.at < MaxWall =>
                 <>(steps > 0 \/ source # "own"))
=============================================================================
