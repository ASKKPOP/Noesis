----------------------------- MODULE HookWire -----------------------------
(* A Nous's hooks wired into the Rust Brain's tick (port piece P4L step 4, D-MIND-11).
   brain-rs/server/src/tick.rs         Brain::tick: the body queues its hook calls (Tick at the head,
                                       ReminderFired after each reminder's memory), then
                                       start_hook_calls, then the mind
   brain-rs/server/src/brain_hooks.rs  HookCall, start_hook_calls
   brain-rs/server/src/hooks.rs        HookEngine: one run per hook at a time; the Tick schedule
   A hook runs in the background and may still run when later ticks arrive; it writes its memory
   when it ends. Two reminders, due at any ticks; one Tick hook every Every ticks; one
   ReminderFired hook that takes every reminder.
   P-HOOKWIRE-01: a Tick hook starts on its first tick, then once Every ticks have passed, never
                  twice in a tick and never while it runs.
   P-HOOKWIRE-02: a ReminderFired hook starts only after that reminder's memory, at most once at a
                  time.
   P-HOOKWIRE-03: everything a hook writes comes after the body of the tick that fired it (the body,
                  its synopsis included, never sees it). *)
EXTENDS Integers, Sequences, FiniteSets

CONSTANTS MaxTick, Every

Notes == {1, 2}
Hooks == {"tick", "rem"}
None == -1

VARIABLES t, phase, due, fired, remMems, queue, running, lastTick, hookMems, bodyDone,
          tickStarts,   \* ticks at which the Tick hook started (ghost)
          remStarts,    \* [tick, note] of each ReminderFired start, with whether its memory existed (ghost)
          runs          \* how many runs of each hook at once (ghost)

vars == <<t, phase, due, fired, remMems, queue, running, lastTick, hookMems, bodyDone, tickStarts, remStarts, runs>>

Init ==
    /\ t = 0 /\ phase = "idle"
    /\ due \in [Notes -> 1..MaxTick]
    /\ fired = {} /\ remMems = {}
    /\ queue = <<>> /\ running = [h \in Hooks |-> None]
    /\ lastTick = None /\ hookMems = {} /\ bodyDone = {}
    /\ tickStarts = {} /\ remStarts = {} /\ runs = [h \in Hooks |-> 0]

\* The head of the body: the Tick call is queued (not started).
StartTick ==
    /\ phase = "idle" /\ t < MaxTick
    /\ t' = t + 1 /\ phase' = "body"
    /\ queue' = <<[ev |-> "Tick"]>>
    /\ UNCHANGED <<due, fired, remMems, running, lastTick, hookMems, bodyDone, tickStarts, remStarts, runs>>

\* The rest of the body: the due reminders fire, each memory written, each call queued after it.
Body ==
    /\ phase = "body"
    /\ LET now == {n \in Notes : due[n] <= t /\ n \notin fired} IN
       /\ fired' = fired \cup now
       /\ remMems' = remMems \cup {<<t, n>> : n \in now}
       /\ queue' = queue \o (IF now = {} THEN <<>>
                             ELSE IF now = {1, 2} THEN <<[ev |-> "rem", note |-> 1], [ev |-> "rem", note |-> 2]>>
                             ELSE <<[ev |-> "rem", note |-> CHOOSE n \in now : TRUE]>>)
    /\ bodyDone' = bodyDone \cup {t}    \* the synopsis is written here too
    /\ phase' = "flush"
    /\ UNCHANGED <<t, due, running, lastTick, hookMems, tickStarts, remStarts, runs>>

\* start_hook_calls: the queued calls in order. A Tick call starts the Tick hook when it is due and
\* free; a ReminderFired call starts its hook when free.
StartOne(c, r, lt, ts, rs, rn) ==
    IF c.ev = "Tick"
    THEN IF (lt = None \/ t - lt >= Every) /\ r["tick"] = None
         THEN <<[r EXCEPT !["tick"] = t], t, ts \cup {t}, rs, [rn EXCEPT !["tick"] = @ + 1]>>
         ELSE <<r, lt, ts, rs, rn>>
    ELSE IF r["rem"] = None
         THEN <<[r EXCEPT !["rem"] = t], lt, ts, rs \cup {<<t, c.note, <<t, c.note>> \in remMems>>}, [rn EXCEPT !["rem"] = @ + 1]>>
         ELSE <<r, lt, ts, rs, rn>>

RECURSIVE Run(_, _)
Run(q, s) == IF q = <<>> THEN s ELSE Run(Tail(q), StartOne(Head(q), s[1], s[2], s[3], s[4], s[5]))

Flush ==
    /\ phase = "flush"
    /\ LET s == Run(queue, <<running, lastTick, tickStarts, remStarts, runs>>) IN
       /\ running' = s[1] /\ lastTick' = s[2] /\ tickStarts' = s[3] /\ remStarts' = s[4] /\ runs' = s[5]
    /\ queue' = <<>> /\ phase' = "idle"
    /\ UNCHANGED <<t, due, fired, remMems, hookMems, bodyDone>>

\* A running hook ends and writes its memory, tagged with the tick that started it.
HookEnds ==
    \E h \in Hooks :
        /\ running[h] # None
        /\ hookMems' = hookMems \cup {<<h, running[h]>>}
        /\ running' = [running EXCEPT ![h] = None]
        /\ runs' = [runs EXCEPT ![h] = @ - 1]
        /\ UNCHANGED <<t, phase, due, fired, remMems, queue, lastTick, bodyDone, tickStarts, remStarts>>

Next == StartTick \/ Body \/ Flush \/ HookEnds

Spec == Init /\ [][Next]_vars

TypeOK == /\ t \in 0..MaxTick /\ phase \in {"idle", "body", "flush"}

\* P-HOOKWIRE-01
TickSpacing == \A a, b \in tickStarts : a # b => (a - b >= Every \/ b - a >= Every)
FirstTickStarts == (1 \in bodyDone /\ phase = "idle") => 1 \in tickStarts
\* P-HOOKWIRE-01, 02
OneRunAtATime == \A h \in Hooks : runs[h] <= 1
\* P-HOOKWIRE-02
ReminderHookAfterItsMemory == \A s \in remStarts : s[3]
\* P-HOOKWIRE-03
HookAfterBody == \A m \in hookMems : m[2] \in bodyDone
NothingStartsInTheBody == phase = "body" => \A h \in Hooks : running[h] # t
=============================================================================
