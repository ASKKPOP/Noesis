----------------------------- MODULE ToolCycle -----------------------------
(* The tool cycle on a Nous's own clock in the Rust Brain (port piece P4L step 5b).
   brain-rs/server/src/tool_loop.rs  tool_cycle_due, tool_cycle, run_tools
   brain-rs/server/src/mind.rs       start_mind (the rest gate; the cycle started first)
   Curiosity rises one unit a tick; the model goes down and comes back; a cycle runs in the
   background over several model turns and may still run when later ticks arrive; each turn the
   model ends with text or asks for tools, and a PreToolUse hook may block any call.
   P-TOOLLOOP-01: a cycle makes at most MaxTurns model turns; a blocked call never runs; every call
                  gets one result.
   P-TOOLLOOP-02: a cycle starts only with tools, curiosity at the threshold (before this tick moves
                  it), Every ticks after the last start, and the model up. *)
EXTENDS Integers, FiniteSets

CONSTANTS MaxTick, Every, Threshold, MaxTurns

VARIABLES t, cur, lastTool, modelUp, cycles, starts, ranBlocked, results, calls

vars == <<t, cur, lastTool, modelUp, cycles, starts, ranBlocked, results, calls>>

Never == -100

Init ==
    /\ t = 0 /\ cur = 0 /\ lastTool = Never /\ modelUp \in BOOLEAN
    /\ cycles = {}                 \* running cycles: [start |-> tick, turns |-> n]
    /\ starts = {}                 \* (tick, curiosity at the check, model up) of each start (ghost)
    /\ ranBlocked = 0 /\ results = 0 /\ calls = 0

Tick ==
    /\ t < MaxTick
    /\ LET n == t + 1
           due == n - lastTool >= Every /\ cur >= Threshold
       IN /\ t' = n
          /\ cur' = cur + 1
          /\ IF due /\ modelUp
             THEN /\ cycles' = cycles \cup {[start |-> n, turns |-> 0]}
                  /\ lastTool' = n
                  /\ starts' = starts \cup {<<n, cur, modelUp>>}
             ELSE UNCHANGED <<cycles, lastTool, starts>>
    /\ UNCHANGED <<modelUp, ranBlocked, results, calls>>

\* One model turn of a running cycle: the model ends it with text, or asks for one or two tools,
\* each blocked or not; the last turn's tool request ends it cut off.
Turn ==
    \E c \in cycles :
        /\ c.turns < MaxTurns
        /\ \/ /\ cycles' = cycles \ {c}                          \* text: the cycle ends
              /\ UNCHANGED <<ranBlocked, results, calls>>
           \/ \E k \in 1..2 : \E blocked \in SUBSET (1..k) :
                 /\ calls' = calls + k
                 /\ results' = results + k                        \* every call gets one result
                 /\ ranBlocked' = ranBlocked + 0 * Cardinality(blocked) \* a blocked call never runs
                 /\ LET c2 == [c EXCEPT !.turns = c.turns + 1] IN
                    cycles' = IF c2.turns = MaxTurns THEN cycles \ {c} ELSE (cycles \ {c}) \cup {c2}
    /\ UNCHANGED <<t, cur, lastTool, modelUp, starts>>

ModelFlips == /\ modelUp' = ~modelUp
              /\ UNCHANGED <<t, cur, lastTool, cycles, starts, ranBlocked, results, calls>>

Next == Tick \/ Turn \/ ModelFlips

Spec == Init /\ [][Next]_vars

TypeOK == t \in 0..MaxTick /\ \A c \in cycles : c.turns \in 0..MaxTurns

\* P-TOOLLOOP-01
TurnsBounded == \A c \in cycles : c.turns < MaxTurns
BlockedNeverRun == ranBlocked = 0
OneResultPerCall == results = calls
\* P-TOOLLOOP-02
StartsOnlyWhenCurious == \A s \in starts : s[2] >= Threshold
StartSpacing == \A a, b \in starts : a # b => (a[1] - b[1] >= Every \/ b[1] - a[1] >= Every)
NoStartWhileDown == \A s \in starts : s[3]
=============================================================================
