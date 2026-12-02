---------------------------- MODULE HookSchedule ----------------------------
(* A Nous's hooks (2026-12-02). docs/superpowers/specs/2026-12-02-nous-hooks-design.md
   brain/src/noesis_brain/hooks/engine.py   HookEngine.on_tick, fire, pre_tool, close
   brain/src/noesis_brain/hooks/config.py   load_hooks (valid or nothing)

   Hooks H, each a Tick hook with its own `every`. Ticks arrive with gaps (the own clock skips sleep);
   a hook run takes any time and may fail or time out; the Brain may stop (close kills every run).
   Other events fire hooks the same way (fire), modelled by Event.

   P-HOOKS-01 no hook runs without a valid hooks.json; P-HOOKS-02 a Tick hook runs at most once per
   tick, never twice within `every`, and runs when due and free; P-HOOKS-03 one run per hook at a time;
   P-HOOKS-05 nothing a run does blocks the tick: ticks are never refused while hooks run. *)
EXTENDS Naturals, FiniteSets

CONSTANTS H, Every, MaxTick, MaxGap

\* The model's `every` per hook (the config binds Every to this): one every tick, one every 3.
EveryVal == [h \in H |-> IF h = "a" THEN 1 ELSE 3]

VARIABLES
    valid,     \* hooks.json was valid at start (TRUE/FALSE, chosen once)
    tick,      \* the current tick
    last,      \* [h -> last tick it started, or 0 = never]
    ranAt,     \* [h -> set of ticks at which it started]
    running,   \* [h -> number of runs in flight]
    everRan,   \* some hook ran
    stopped,
    missed     \* a tick where a hook was due and free but did not start

vars == <<valid, tick, last, ranAt, running, everRan, stopped, missed>>

Init == valid \in BOOLEAN /\ tick = 0 /\ last = [h \in H |-> 0] /\ ranAt = [h \in H |-> {}]
        /\ running = [h \in H |-> 0] /\ everRan = FALSE /\ stopped = FALSE /\ missed = FALSE

Due(h, t) == last[h] = 0 \/ t - last[h] >= Every[h]
Free(h) == running[h] = 0

\* on_tick: every hook due and free starts; the tick itself always goes through.
Tick == ~stopped /\ \E g \in 1..MaxGap : tick + g <= MaxTick
    /\ LET t == tick + g
           starts == {h \in H : valid /\ Due(h, t) /\ Free(h)}
       IN /\ tick' = t
          /\ last' = [h \in H |-> IF h \in starts THEN t ELSE last[h]]
          /\ ranAt' = [h \in H |-> IF h \in starts THEN ranAt[h] \cup {t} ELSE ranAt[h]]
          /\ running' = [h \in H |-> IF h \in starts THEN running[h] + 1 ELSE running[h]]
          /\ everRan' = (everRan \/ starts # {})
          /\ missed' = (missed \/ \E h \in H : valid /\ Due(h, t) /\ Free(h) /\ h \notin starts)
          /\ UNCHANGED <<valid, stopped>>

\* A run ends: success, failure or timeout alike.
Finish(h) == running[h] > 0 /\ running' = [running EXCEPT ![h] = @ - 1]
    /\ UNCHANGED <<valid, tick, last, ranAt, everRan, stopped, missed>>

\* BrainApp.stop -> HookEngine.close: every run is killed.
Stop == ~stopped /\ stopped' = TRUE /\ running' = [h \in H |-> 0]
    /\ UNCHANGED <<valid, tick, last, ranAt, everRan, missed>>

Next == Tick \/ (\E h \in H : Finish(h)) \/ Stop

Spec == Init /\ [][Next]_vars /\ \A h \in H : WF_vars(Finish(h))

TypeOK == valid \in BOOLEAN /\ tick \in 0..MaxTick /\ \A h \in H : running[h] \in Nat

\* P-HOOKS-01
OffWithoutFile == ~valid => ~everRan
\* P-HOOKS-02: runs of one hook are at least `every` apart (so never twice on one tick)
Spacing == \A h \in H : \A a, b \in ranAt[h] : a # b => (a - b >= Every[h] \/ b - a >= Every[h])
\* P-HOOKS-02: a hook due and free on a tick always starts on it
NeverMissed == ~missed
\* P-HOOKS-03
OneRunEach == \A h \in H : running[h] <= 1
\* P-HOOKS-05: once stopped nothing is left running
StopKills == stopped => \A h \in H : running[h] = 0
=============================================================================
