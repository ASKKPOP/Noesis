---------------------------- MODULE HelperTurn ----------------------------
(* Helpers at work in the owner's chat (2026-12-07, D-MIND-14 wired).
   docs/superpowers/specs/2026-12-02-nous-helpers-board-design.md § Wiring
   brain-rs/server/src/helpers.rs (LeadTools, run_helper), brain-rs/server/src/tool_loop.rs (run_tools_with),
   brain-rs/server/src/brain.rs (chat_turn_with)

   Chat turns run at once (the HTTP server serialises nothing). In each, the lead's tool loop: a model turn
   answers text (the reply), fails (the turn fails), or asks for 1-2 calls; a call is an ordinary tool or
   helper_run. helper_run is refused (an error result) when the turn already ran RunsMax helpers or another helper
   runs anywhere (one lock for the Brain); otherwise the assignment is written on the board, the lock is taken and
   the helper's own loop runs: at most HelperTurns model turns, each text (its answer), a failure, or 1-2 tool
   calls. Whatever the helper comes to, the lock is released and the lead gets a result and goes on. Stop can be
   pressed at any moment; both loops check it where run_tools_with does: after a model turn that asked for
   tools, before each tool and after each tool (never before a model turn). hasTeam FALSE is a Brain without a
   valid helper: helper_run is not offered.

   P-HELPERS-02 one helper at a time in the Brain; at most RunsMax runs a turn; at most HelperTurns model turns a run.
   P-HELPERS-03 a helper never fails its turn: a turn fails only when the lead's own model failed.
   P-HELPERS-04 without helpers no helper runs and the board is never written.
   P-HELPERS-05 the assignment is on the board before the helper's first model turn; every helper call is
                recorded (journal, actions, audit digest) in the step that ends it.
   P-HELPERS-06 after Stop at most one more model turn starts in the turn, and the turn ends stopped (or with the
                answer that model turn gave). *)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS Turns, LeadTurns, HelperTurns, RunsMax

HelperPc == {"h_model", "h_check", "h_tools", "h_after"}
Pcs == {"l_model", "l_check", "l_tools", "l_after", "done"} \cup HelperPc

VARIABLES hasTeam, pc, lt, pending, runs, ht, hcalls, lock, stop, postStop, outcome, leadFailed,
          board, hmade, hrecorded

vars == <<hasTeam, pc, lt, pending, runs, ht, hcalls, lock, stop, postStop, outcome, leadFailed, board, hmade, hrecorded>>

Init ==
    /\ hasTeam \in BOOLEAN
    /\ pc = [t \in Turns |-> "l_model"]
    /\ lt = [t \in Turns |-> 0]
    /\ pending = [t \in Turns |-> <<>>]
    /\ runs = [t \in Turns |-> 0]
    /\ ht = [t \in Turns |-> 0]
    /\ hcalls = [t \in Turns |-> 0]
    /\ lock = 0
    /\ stop = [t \in Turns |-> FALSE]
    /\ postStop = [t \in Turns |-> 0]
    /\ outcome = [t \in Turns |-> "none"]
    /\ leadFailed = [t \in Turns |-> FALSE]
    /\ board = [t \in Turns |-> 0]
    /\ hmade = [t \in Turns |-> 0]
    /\ hrecorded = [t \in Turns |-> 0]

Calls == IF hasTeam THEN {"o", "h"} ELSE {"o"}
Batches == {<<a>> : a \in Calls} \cup {<<a, b>> : a \in Calls, b \in Calls}

\* A model turn starts; counted when Stop was already pressed (P-HELPERS-06).
Started(t) == postStop' = [postStop EXCEPT ![t] = @ + (IF stop[t] THEN 1 ELSE 0)]

Finish(t, o) == pc' = [pc EXCEPT ![t] = "done"] /\ outcome' = [outcome EXCEPT ![t] = o]

\* ---- the lead's loop ----
LeadModel(t) ==
    /\ pc[t] = "l_model"
    /\ IF lt[t] = LeadTurns
       THEN Finish(t, "reply") /\ UNCHANGED <<lt, pending, postStop, leadFailed>>   \* truncated: an empty reply
       ELSE /\ lt' = [lt EXCEPT ![t] = @ + 1] /\ Started(t)
            /\ \/ Finish(t, "reply") /\ UNCHANGED <<pending, leadFailed>>
               \/ Finish(t, "failed") /\ leadFailed' = [leadFailed EXCEPT ![t] = TRUE] /\ UNCHANGED pending
               \/ \E b \in Batches : pending' = [pending EXCEPT ![t] = b] /\ pc' = [pc EXCEPT ![t] = "l_check"]
                                     /\ UNCHANGED <<outcome, leadFailed>>
    /\ UNCHANGED <<hasTeam, runs, ht, hcalls, lock, stop, board, hmade, hrecorded>>

LeadCheck(t) ==
    /\ pc[t] = "l_check"
    /\ IF stop[t] THEN Finish(t, "stopped") ELSE pc' = [pc EXCEPT ![t] = "l_tools"] /\ UNCHANGED outcome
    /\ UNCHANGED <<hasTeam, lt, pending, runs, ht, hcalls, lock, stop, postStop, leadFailed, board, hmade, hrecorded>>

\* Before each tool: stop? then the call. helper_run: refused (error result), or the helper starts.
LeadTool(t) ==
    /\ pc[t] = "l_tools"
    /\ IF stop[t]
       THEN Finish(t, "stopped") /\ UNCHANGED <<pending, runs, ht, lock, board>>
       ELSE /\ pending' = [pending EXCEPT ![t] = Tail(@)]
            /\ UNCHANGED outcome
            /\ IF Head(pending[t]) = "h" /\ runs[t] < RunsMax /\ lock = 0
               THEN /\ board' = [board EXCEPT ![t] = @ + 1]          \* the assignment first
                    /\ runs' = [runs EXCEPT ![t] = @ + 1]
                    /\ lock' = t
                    /\ ht' = [ht EXCEPT ![t] = 0]
                    /\ pc' = [pc EXCEPT ![t] = "h_model"]
               ELSE /\ pc' = [pc EXCEPT ![t] = "l_after"]           \* an ordinary tool, or a refused run
                    /\ UNCHANGED <<runs, ht, lock, board>>
    /\ UNCHANGED <<hasTeam, lt, hcalls, stop, postStop, leadFailed, hmade, hrecorded>>

LeadAfter(t) ==
    /\ pc[t] = "l_after"
    /\ IF stop[t] THEN Finish(t, "stopped")
       ELSE pc' = [pc EXCEPT ![t] = IF pending[t] = <<>> THEN "l_model" ELSE "l_tools"] /\ UNCHANGED outcome
    /\ UNCHANGED <<hasTeam, lt, pending, runs, ht, hcalls, lock, stop, postStop, leadFailed, board, hmade, hrecorded>>

\* ---- a helper's loop; every way out releases the lock and hands the lead a result ----
Back(t) == pc' = [pc EXCEPT ![t] = "l_after"] /\ lock' = 0

HelperModel(t) ==
    /\ pc[t] = "h_model"
    /\ IF ht[t] = HelperTurns
       THEN Back(t) /\ UNCHANGED <<ht, hcalls, postStop>>                     \* no answer in time: an error result
       ELSE /\ ht' = [ht EXCEPT ![t] = @ + 1] /\ Started(t)
            /\ \/ Back(t) /\ UNCHANGED hcalls                                  \* its answer
               \/ Back(t) /\ UNCHANGED hcalls                                  \* its model failed: an error result
               \/ \E n \in 1..2 : hcalls' = [hcalls EXCEPT ![t] = n] /\ pc' = [pc EXCEPT ![t] = "h_check"] /\ UNCHANGED lock
    /\ UNCHANGED <<hasTeam, lt, pending, runs, stop, outcome, leadFailed, board, hmade, hrecorded>>

HelperCheck(t) ==
    /\ pc[t] = "h_check"
    /\ IF stop[t] THEN Back(t) ELSE pc' = [pc EXCEPT ![t] = "h_tools"] /\ UNCHANGED lock
    /\ UNCHANGED <<hasTeam, lt, pending, runs, ht, hcalls, stop, postStop, outcome, leadFailed, board, hmade, hrecorded>>

HelperTool(t) ==
    /\ pc[t] = "h_tools"
    /\ IF stop[t]
       THEN Back(t) /\ UNCHANGED <<hcalls, hmade, hrecorded>>
       ELSE /\ hcalls' = [hcalls EXCEPT ![t] = @ - 1]
            /\ hmade' = [hmade EXCEPT ![t] = @ + 1]
            /\ hrecorded' = [hrecorded EXCEPT ![t] = @ + 1]                    \* on_call, before the result returns
            /\ pc' = [pc EXCEPT ![t] = "h_after"] /\ UNCHANGED lock
    /\ UNCHANGED <<hasTeam, lt, pending, runs, ht, stop, postStop, outcome, leadFailed, board>>

HelperAfter(t) ==
    /\ pc[t] = "h_after"
    /\ IF stop[t] THEN Back(t)
       ELSE pc' = [pc EXCEPT ![t] = IF hcalls[t] = 0 THEN "h_model" ELSE "h_tools"] /\ UNCHANGED lock
    /\ UNCHANGED <<hasTeam, lt, pending, runs, ht, hcalls, stop, postStop, outcome, leadFailed, board, hmade, hrecorded>>

\* The owner presses Stop for a running turn.
Stop(t) ==
    /\ pc[t] # "done" /\ ~stop[t]
    /\ stop' = [stop EXCEPT ![t] = TRUE]
    /\ UNCHANGED <<hasTeam, pc, lt, pending, runs, ht, hcalls, lock, postStop, outcome, leadFailed, board, hmade, hrecorded>>

Next == \E t \in Turns :
    LeadModel(t) \/ LeadCheck(t) \/ LeadTool(t) \/ LeadAfter(t)
    \/ HelperModel(t) \/ HelperCheck(t) \/ HelperTool(t) \/ HelperAfter(t) \/ Stop(t)

Spec == Init /\ [][Next]_vars /\ \A t \in Turns : WF_vars(LeadModel(t) \/ LeadCheck(t) \/ LeadTool(t) \/ LeadAfter(t)
                                                          \/ HelperModel(t) \/ HelperCheck(t) \/ HelperTool(t) \/ HelperAfter(t))

TypeOK ==
    /\ hasTeam \in BOOLEAN
    /\ pc \in [Turns -> Pcs]
    /\ lock \in {0} \cup Turns
    /\ runs \in [Turns -> 0..RunsMax]
    /\ ht \in [Turns -> 0..HelperTurns]
    /\ outcome \in [Turns -> {"none", "reply", "stopped", "failed"}]

\* P-HELPERS-02: one helper at a time, and the lock is held exactly by the turn whose helper runs
OneHelper == \A t \in Turns : (pc[t] \in HelperPc) <=> (lock = t)
RunsBound == \A t \in Turns : runs[t] <= RunsMax
HelperTurnsBound == \A t \in Turns : ht[t] <= HelperTurns
\* P-HELPERS-03: a turn fails only because the lead's own model failed
Contained == \A t \in Turns : outcome[t] = "failed" => leadFailed[t]
\* P-HELPERS-04: without helpers, no helper ever runs and nothing is written on the board
OffUnchanged == ~hasTeam => \A t \in Turns : runs[t] = 0 /\ board[t] = 0 /\ pc[t] \notin HelperPc
\* P-HELPERS-05: every run's assignment is on the board before it starts; every helper call is recorded
AssignedFirst == \A t \in Turns : board[t] = runs[t]
Recorded == \A t \in Turns : hrecorded[t] = hmade[t]
\* P-HELPERS-06: after Stop at most one more model turn starts in a turn
StopBound == \A t \in Turns : postStop[t] <= 1

\* Every turn ends, and its helper's lock with it.
Ends == \A t \in Turns : <>(pc[t] = "done")
LockFreed == <>[](lock = 0)
=============================================================================
