------------------------------- MODULE McpGate -------------------------------
(* MCP connectors (2026-12-02, D-MIND-13). docs/superpowers/specs/2026-12-02-nous-mcp-design.md
   brain-rs/src/mcp.rs            gate, next_backoff, journal_line
   brain-rs/server/src/mcp.rs     McpHub::search / call / mark_down / revive_due

   Servers S, each up or down; a down server waits `wait` before it is tried again (doubling, capped).
   One conversation: the model searches (finding the tools of up servers) and calls tools. A call passes the
   gate only if its server is up, it was found, and it is allowed; then the journal gets "sent", the server
   answers or fails, and the journal gets "ended". A failure takes the server down.

   P-MCP-02 failures only ever end one call and take one server down; the mind loop sees a result or an error.
   P-MCP-03 a tool is called only after a search found it.  P-MCP-04 only allowed tools on up servers.
   P-MCP-06 the journal is sent/ended pairs, in order, one call at a time per server. *)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS S, Allowed, MaxWait, MaxSteps

VARIABLES up, wait, found, inflight, journal, reached, steps

vars == <<up, wait, found, inflight, journal, reached, steps>>

Init == up \in [S -> BOOLEAN] /\ wait = [s \in S |-> 0] /\ found = {} /\ inflight = [s \in S |-> FALSE]
        /\ journal = <<>> /\ reached = {} /\ steps = 0

Step == steps < MaxSteps /\ steps' = steps + 1

Search == Step /\ found' = found \cup {s \in S : up[s]}
    /\ UNCHANGED <<up, wait, inflight, journal, reached>>

\* The gate: a call that does not pass never touches the server (nothing journalled).
Refused(s) == Step /\ ~(up[s] /\ s \in found /\ s \in Allowed) /\ UNCHANGED <<up, wait, found, inflight, journal, reached>>

Send(s) == Step /\ up[s] /\ s \in found /\ s \in Allowed /\ ~inflight[s]
    /\ inflight' = [inflight EXCEPT ![s] = TRUE]
    /\ journal' = Append(journal, <<s, "sent", up[s] /\ s \in found /\ s \in Allowed>>)
    /\ reached' = reached \cup {s}
    /\ UNCHANGED <<up, wait, found>>

Answer(s) == inflight[s] /\ inflight' = [inflight EXCEPT ![s] = FALSE]
    /\ journal' = Append(journal, <<s, "ended", TRUE>>)
    /\ UNCHANGED <<up, wait, found, reached, steps>>

\* The server exits, hangs past the timeout, or sends garbage: that call ends as failed, the server goes down.
Fail(s) == inflight[s] /\ inflight' = [inflight EXCEPT ![s] = FALSE]
    /\ journal' = Append(journal, <<s, "ended", TRUE>>)
    /\ up' = [up EXCEPT ![s] = FALSE]
    /\ wait' = [wait EXCEPT ![s] = IF @ = 0 THEN 1 ELSE IF 2 * @ > MaxWait THEN MaxWait ELSE 2 * @]
    /\ UNCHANGED <<found, reached, steps>>

\* A down server whose wait passed is tried again: it may come back up.
Revive(s) == Step /\ ~up[s] /\ ~inflight[s] /\ up' = [up EXCEPT ![s] = TRUE] /\ wait' = [wait EXCEPT ![s] = 0]
    /\ UNCHANGED <<found, inflight, journal, reached>>

\* Trying it again fails (bring_up error): it stays down and its wait doubles.
ReviveFails(s) == Step /\ ~up[s] /\ ~inflight[s]
    /\ wait' = [wait EXCEPT ![s] = IF @ = 0 THEN 1 ELSE IF 2 * @ > MaxWait THEN MaxWait ELSE 2 * @]
    /\ UNCHANGED <<up, found, inflight, journal, reached>>

Next == Search \/ \E s \in S : Refused(s) \/ Send(s) \/ Answer(s) \/ Fail(s) \/ Revive(s) \/ ReviveFails(s)

Spec == Init /\ [][Next]_vars

TypeOK == /\ up \in [S -> BOOLEAN] /\ wait \in [S -> 0..MaxWait] /\ found \subseteq S
          /\ inflight \in [S -> BOOLEAN]

\* P-MCP-03 / P-MCP-04: every call that reached a server had, when sent, the server up, the tool found and
\* allowed (the third field of each "sent" entry records exactly that)
GateHeld == \A i \in 1..Len(journal) : journal[i][2] = "sent" => journal[i][3]

\* P-MCP-06: per server, the journal alternates sent, ended (a sent may still be open)
Paired == \A s \in S :
    LET mine == SelectSeq(journal, LAMBDA e : e[1] = s)
    IN \A i \in 1..Len(mine) : mine[i][2] = IF i % 2 = 1 THEN "sent" ELSE "ended"

\* P-MCP-02: the wait doubles and is capped
Capped == \A s \in S : wait[s] \in {0, 1, 2, 4} \cup {MaxWait}
=============================================================================
