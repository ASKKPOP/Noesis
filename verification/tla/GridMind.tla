----------------------------- MODULE GridMind ------------------------------
(* The mind and the tool cycle of a Rust Brain on a Grid (port piece P4 PR 3, 2026-12-05).
   brain-rs/src/prompts.rs        places_from
   brain-rs/server/src/mind.rs    finish_decision (speak, move)
   brain-rs/server/src/tool_loop.rs  tool_cycle, tool_cycle_due
   A decision reads where the Nous stands, the Grid's map then changes at any moment, and the model
   answers anything. A tool cycle runs up to MaxCalls calls and the model may fail at any point;
   what ran is mirrored once when it ends, either way.
   P-GRIDMIND-01: a move names only a place read as reachable for that decision.
   P-GRIDMIND-02: speech is posted on a Grid and only remembered off it.
   P-GRIDMIND-03: the mirror is exactly the calls that ran, once; none when none ran.
   P-GRIDMIND-04: on a Grid no connector call and no Grid tool call runs in a cycle. *)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS Places, MaxCalls, MaxDecisions

Tools == {"builtin", "connector", "gridtool"}
Replies == {[act |-> "move", to |-> p] : p \in Places} \cup {[act |-> a, to |-> "none"] : a \in {"speak", "blank", "rest"}}

VARIABLES onGrid, map, phase, seen, decisions,
          moves,       \* <<destination, what had been read as reachable>>
          said,        \* speech posted
          wanted,      \* speech only remembered
          spoke,       \* speak replies with text
          cycle,       \* "idle", "running", "done"
          ran,         \* the calls that ran
          mirrored,    \* what was posted to the Grid
          mirrors      \* how often a mirror was posted

vars == <<onGrid, map, phase, seen, decisions, moves, said, wanted, spoke, cycle, ran, mirrored, mirrors>>

Init == /\ onGrid \in BOOLEAN /\ map \in SUBSET Places /\ phase = "idle" /\ seen = {} /\ decisions = 0
        /\ moves = {} /\ said = 0 /\ wanted = 0 /\ spoke = 0
        /\ cycle = "idle" /\ ran = <<>> /\ mirrored = <<>> /\ mirrors = 0

MapChanges == /\ map' \in SUBSET Places
              /\ UNCHANGED <<onGrid, phase, seen, decisions, moves, said, wanted, spoke, cycle, ran, mirrored, mirrors>>

\* One planner-or-decision step at a time; off a Grid there are no places.
Start == /\ phase = "idle" /\ decisions < MaxDecisions /\ phase' = "reading" /\ decisions' = decisions + 1
         /\ UNCHANGED <<onGrid, map, seen, moves, said, wanted, spoke, cycle, ran, mirrored, mirrors>>

Read == /\ phase = "reading" /\ phase' = "asking" /\ seen' = IF onGrid THEN map ELSE {}
        /\ UNCHANGED <<onGrid, map, decisions, moves, said, wanted, spoke, cycle, ran, mirrored, mirrors>>

Answer == /\ phase = "asking" /\ phase' = "idle"
          /\ \E r \in Replies \cup {[act |-> "fail", to |-> "none"]} :
               /\ moves' = IF r.act = "move" /\ onGrid /\ r.to \in seen THEN moves \cup {<<r.to, seen>>} ELSE moves
               /\ said' = IF r.act = "speak" /\ onGrid THEN said + 1 ELSE said
               /\ wanted' = IF r.act = "speak" /\ ~onGrid THEN wanted + 1 ELSE wanted
               /\ spoke' = IF r.act = "speak" THEN spoke + 1 ELSE spoke
          /\ UNCHANGED <<onGrid, map, seen, decisions, cycle, ran, mirrored, mirrors>>

Offered == IF onGrid THEN {"builtin"} ELSE {"builtin", "connector"}

CycleStarts == /\ cycle = "idle" /\ cycle' = "running"
               /\ UNCHANGED <<onGrid, map, phase, seen, decisions, moves, said, wanted, spoke, ran, mirrored, mirrors>>

\* The model asks for any tool; only an offered one runs.
Call == /\ cycle = "running" /\ Len(ran) < MaxCalls
        /\ \E t \in Tools : t \in Offered /\ ran' = Append(ran, t)
        /\ UNCHANGED <<onGrid, map, phase, seen, decisions, moves, said, wanted, spoke, cycle, mirrored, mirrors>>

\* The loop ends with the model's text, with its failure or at the turn limit: all mirror alike.
CycleEnds == /\ cycle = "running" /\ cycle' = "done"
             /\ IF onGrid /\ ran # <<>>
                THEN mirrored' = ran /\ mirrors' = mirrors + 1
                ELSE UNCHANGED <<mirrored, mirrors>>
             /\ UNCHANGED <<onGrid, map, phase, seen, decisions, moves, said, wanted, spoke, ran>>

Next == MapChanges \/ Start \/ Read \/ Answer \/ CycleStarts \/ Call \/ CycleEnds

Spec == Init /\ [][Next]_vars /\ WF_vars(Read) /\ WF_vars(Answer) /\ WF_vars(CycleEnds)

TypeOK == /\ onGrid \in BOOLEAN /\ map \subseteq Places /\ seen \subseteq Places
          /\ phase \in {"idle", "reading", "asking"} /\ cycle \in {"idle", "running", "done"}
MoveOnlyToAReadPlace == \A m \in moves : m[1] \in m[2]
NoMoveOffAGrid == ~onGrid => moves = {}
SpeechGoesOneWay == IF onGrid THEN wanted = 0 /\ said = spoke ELSE said = 0 /\ wanted = spoke
MirrorIsWhatRan == /\ mirrors <= 1
                   /\ (cycle = "done" /\ onGrid) => mirrored = ran
                   /\ mirrors = 0 <=> (mirrored = <<>>)
NoMirrorOffAGrid == ~onGrid => mirrors = 0
OnlyBuiltInOnAGrid == onGrid => \A i \in 1..Len(ran) : ran[i] = "builtin"

\* A started step and a started cycle end.
StepEnds == (phase = "reading") ~> (phase = "idle")
CycleCloses == (cycle = "running") ~> (cycle = "done")
=============================================================================
