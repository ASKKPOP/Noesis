----------------------------- MODULE WorldSight -----------------------------
(* A Rust Brain on a Grid looks at its surroundings (port piece P4 PR 2, 2026-12-05).
   brain-rs/server/src/tick.rs  refresh_world_sight, perceive
   brain-rs/server/src/grid.rs  fetch_list
   brain-rs/src/aisthesis.rs    Aisthesis::perceive
   The Grid's world (a set of things, each with a status) changes at any moment. A tick counts a
   sight call, reads the world when it is the first or every Every-th call (a read may fail, which
   leaves an empty world), then compares the cached world with the one perceived at the tick before.
   P-SIGHT-01: one read on calls 1, Every+1, 2*Every+1 ... and none between.
   P-SIGHT-02: a failed read never stops the tick.
   P-SIGHT-03: the first look notices nothing; later exactly what appeared, vanished or changed.
   P-SIGHT-04: a memory exactly when something appeared or vanished, at most one per tick. *)
EXTENDS Integers, FiniteSets

CONSTANTS Things, Statuses, Every, MaxCalls

\* A cached or perceived reading is <<>> (none yet) or <<world>>.
Absent == "-"
Worlds == [Things -> Statuses \cup {Absent}]
Empty == [t \in Things |-> Absent]
None == <<>>

VARIABLES world,     \* the Grid's world now
          phase,     \* "idle", "reading" (a read is out), "looking"
          calls,     \* sight calls so far
          cache,     \* the cached reading, or None
          model,     \* the world perceived last, or None
          reads,     \* the calls that read
          done,      \* ticks finished
          memories,  \* ticks that wrote a memory
          bad        \* a rule broken

vars == <<world, phase, calls, cache, model, reads, done, memories, bad>>

Init == /\ world \in Worlds /\ phase = "idle" /\ calls = 0 /\ cache = None /\ model = None
        /\ reads = {} /\ done = 0 /\ memories = {} /\ bad = FALSE

Change == \E w \in Worlds : world' = w
          /\ UNCHANGED <<phase, calls, cache, model, reads, done, memories, bad>>

Due(c, held) == held = None \/ c % Every = 1

StartTick == /\ phase = "idle" /\ calls < MaxCalls
             /\ calls' = calls + 1
             /\ phase' = IF Due(calls + 1, cache) THEN "reading" ELSE "looking"
             /\ UNCHANGED <<world, cache, model, reads, done, memories, bad>>

\* The read answers with the world as it is, or fails and leaves an empty one.
Read(result) == /\ phase = "reading"
                /\ cache' = <<result>>
                /\ reads' = reads \cup {calls}
                /\ phase' = "looking"
                /\ UNCHANGED <<world, calls, model, done, memories, bad>>

Moved(old, new) == {t \in Things : (old[t] = Absent) # (new[t] = Absent)}
Changed(old, new) == {t \in Things : old[t] # Absent /\ new[t] # Absent /\ old[t] # new[t]}

Noticed == IF model = None THEN {} ELSE Moved(model[1], cache[1]) \cup Changed(model[1], cache[1])
Salient == IF model = None THEN {} ELSE Moved(model[1], cache[1])

Look == /\ phase = "looking"
        /\ memories' = IF Salient # {} THEN memories \cup {calls} ELSE memories
        /\ bad' = \/ bad
                  \/ (model = None /\ Noticed # {})
                  \/ (model # None /\ model = cache /\ Noticed # {})
                  \/ (model # None /\ Noticed # {t \in Things : model[1][t] # cache[1][t]})
                  \/ (calls \notin reads /\ Noticed # {})
        /\ model' = cache
        /\ done' = done + 1
        /\ phase' = "idle"
        /\ UNCHANGED <<world, calls, cache, reads>>

Next == Change \/ StartTick \/ Read(world) \/ Read(Empty) \/ Look

Spec == Init /\ [][Next]_vars /\ WF_vars(Read(world) \/ Read(Empty)) /\ WF_vars(Look)

TypeOK == /\ world \in Worlds /\ phase \in {"idle", "reading", "looking"}
          /\ calls \in 0..MaxCalls /\ (cache = None \/ cache[1] \in Worlds) /\ (model = None \/ model[1] \in Worlds)
          /\ reads \subseteq 1..MaxCalls /\ memories \subseteq 1..MaxCalls
ReadsOnSchedule == \A c \in 1..calls :
                      (phase # "reading" \/ c < calls) => (c \in reads <=> c % Every = 1)
OnlyRealChange == ~bad
MemoryOnlyAfterARead == memories \subseteq (reads \ {1})
EveryStartedTickDone == phase = "idle" => done = calls

\* Every tick that starts, finishes, whether or not its read succeeds.
Finishes == (phase # "idle") ~> (phase = "idle")
=============================================================================
