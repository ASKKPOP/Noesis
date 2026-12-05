---------------------------- MODULE ConnectorRun ----------------------------
(* The owner's connectors in the running Rust Brain (D-MIND-13), P-CONNRUN-01..03, -05.
   brain-rs/server/src/connectors.rs   Connectors::start / close, Session
   brain-rs/server/src/mcp.rs          McpHub::bring_up_all / bring_up / report / revive_due / close
   brain-rs/server/src/brain.rs        connector_status, local_tools, chat_turn_with

   Servers S, of which Valid are valid entries of mcp.json. `proc` is the processes alive, `st` what the
   Brain holds, `shown` whether it says "running". A server may die at any time; the Brain notices when it
   next looks (a server busy with a call is left as it was). One tool loop at a time: `found` is what
   its searches returned. The gate and the journal are McpGate.tla. *)
EXTENDS Naturals, FiniteSets

CONSTANTS S, Valid, MaxSteps

VARIABLES booted, closed, st, proc, busy, shown, found, offered, said, steps

vars == <<booted, closed, st, proc, busy, shown, found, offered, said, steps>>

Init ==
    /\ booted = FALSE /\ closed = FALSE /\ st = [s \in S |-> "off"] /\ proc = {} /\ busy = {}
    /\ shown = {} /\ found = {} /\ offered = {} /\ said = <<{}, {}, {}>> /\ steps = 0

Step == steps < MaxSteps /\ steps' = steps + 1

\* Start: the servers are handed to a background task; the Brain serves from here on.
Boot ==
    /\ ~booted /\ ~closed /\ booted' = TRUE
    /\ st' = [s \in S |-> IF s \in Valid THEN "due" ELSE "off"]
    /\ UNCHANGED <<closed, proc, busy, shown, found, offered, said, steps>>

\* bring_up: the process is spawned ...
Spawn(s) ==
    /\ ~closed /\ st[s] = "due" /\ st' = [st EXCEPT ![s] = "starting"] /\ proc' = proc \cup {s}
    /\ UNCHANGED <<booted, closed, busy, shown, found, offered, said, steps>>

\* ... and lists its tools, or fails (exit, hang, garbage) and is killed.
Ready(s) ==
    /\ st[s] = "starting" /\ s \in proc /\ st' = [st EXCEPT ![s] = "up"] /\ shown' = shown \cup {s}
    /\ UNCHANGED <<booted, closed, proc, busy, found, offered, said, steps>>

StartFails(s) ==
    /\ st[s] = "starting" /\ st' = [st EXCEPT ![s] = "down"] /\ proc' = proc \ {s}
    /\ UNCHANGED <<booted, closed, busy, shown, found, offered, said, steps>>

Dies(s) ==
    /\ Step /\ s \in proc /\ proc' = proc \ {s}
    /\ UNCHANGED <<booted, closed, st, busy, shown, found, offered, said>>

Busy(s) ==
    /\ Step /\ st[s] = "up" /\ s \notin busy /\ busy' = busy \cup {s}
    /\ UNCHANGED <<booted, closed, st, proc, shown, found, offered, said>>

Done(s) ==
    /\ s \in busy /\ busy' = busy \ {s}
    /\ UNCHANGED <<booted, closed, st, proc, shown, found, offered, said, steps>>

Dead == {s \in S : st[s] = "up" /\ s \notin proc /\ s \notin busy}

\* report(): never waits. A server not busy whose process is gone is marked down, then the flags are read.
Report ==
    /\ Step /\ booted
    /\ st' = [s \in S |-> IF s \in Dead THEN "down" ELSE st[s]]
    /\ shown' = shown \ Dead
    /\ said' = <<shown \ Dead, proc, busy>>
    /\ UNCHANGED <<booted, closed, proc, busy, found, offered>>

Revive(s) ==
    /\ Step /\ ~closed /\ st[s] = "down" /\ s \notin busy /\ st' = [st EXCEPT ![s] = "due"]
    /\ UNCHANGED <<booted, closed, proc, busy, shown, found, offered, said>>

\* A chat turn or tool cycle: its own session, nothing found.
NewLoop ==
    /\ Step /\ booted /\ ~closed /\ found' = {} /\ offered' = {}
    /\ UNCHANGED <<booted, closed, st, proc, busy, shown, said>>

Search ==
    /\ Step /\ booted /\ ~closed /\ found' = found \cup shown
    /\ UNCHANGED <<booted, closed, st, proc, busy, shown, offered, said>>

\* A model turn is offered ToolSearch and what this loop found. No server's state is waited for.
ModelTurn ==
    /\ Step /\ booted /\ ~closed /\ offered' = found
    /\ UNCHANGED <<booted, closed, st, proc, busy, shown, found, said>>

\* close(): the starting task is aborted and every server dropped; nothing starts after.
Close ==
    /\ ~closed /\ closed' = TRUE /\ proc' = {} /\ busy' = {} /\ shown' = {}
    /\ st' = [s \in S |-> "off"]
    /\ UNCHANGED <<booted, found, offered, said, steps>>

Next ==
    \/ Boot \/ Report \/ NewLoop \/ Search \/ ModelTurn \/ Close
    \/ \E s \in S : Spawn(s) \/ Ready(s) \/ StartFails(s) \/ Dies(s) \/ Busy(s) \/ Done(s) \/ Revive(s)

Fairness == WF_vars(Boot) /\ \A s \in S : WF_vars(Spawn(s)) /\ WF_vars(Ready(s) \/ StartFails(s))
Spec == Init /\ [][Next]_vars /\ Fairness

TypeOK ==
    /\ st \in [S -> {"off", "due", "starting", "up", "down"}] /\ proc \subseteq S /\ busy \subseteq S
    /\ shown \subseteq S /\ found \subseteq S /\ offered \subseteq S

\* P-CONNRUN-01: only valid servers ever run.
OnlyValid == proc \subseteq Valid /\ shown \subseteq Valid
\* P-CONNRUN-01: serving waits for no server: once booted a model turn can always go.
ServingNeverWaits == (booted /\ ~closed /\ steps < MaxSteps) => ENABLED ModelTurn
\* P-CONNRUN-02: a loop is offered only what its own searches returned.
OfferedWasFound == offered \subseteq found
\* P-CONNRUN-03: what was last said to be running was alive then, unless it was busy with a call.
SaidIsTrue == said[1] \subseteq (said[2] \cup said[3])
\* P-CONNRUN-05
NothingAfterClose == closed => proc = {}

\* P-CONNRUN-01: every valid server is brought up or found down.
EveryValidIsTried == \A s \in Valid : <>(st[s] \in {"up", "down"} \/ closed)
=============================================================================
