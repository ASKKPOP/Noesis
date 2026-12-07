----------------------------- MODULE HookDrain -----------------------------
(* HookEngine.drain (2026-12-03). brain/src/noesis_brain/hooks/engine.py

   Each background hook is a task: "run" (still running), "done" (finished; the callback that takes it
   out of the engine's set is queued on the event loop) or "gone" (taken out). The event loop moves a
   task on only while drain is suspended in an await: a step of drain that does not yield lets nothing
   else run. drain is entered in any state, a finished task's callback possibly still queued.

   Old = TRUE models the drain before the fix: `while tasks: await gather(all tasks)`. On Python >= 3.12
   gathering tasks that are all done finishes without yielding, so with only "done" tasks left drain
   loops without the queued callbacks ever running. Old = FALSE is the fix: wait only on tasks still
   running, and leave once none is.

   P-HOOKS-07 drain ends (liveness), and when it ends no hook is still running (safety). *)
EXTENDS FiniteSets

CONSTANTS T, Old

VARIABLES st, pc, waitOn
vars == <<st, pc, waitOn>>

Init == st \in [T -> {"run", "done", "gone"}] /\ pc = "check" /\ waitOn = {}

Running == {t \in T : st[t] = "run"}
InSet == {t \in T : st[t] # "gone"}

\* drain's loop test and the await it starts.
Check == pc = "check" /\ st' = st
    /\ IF Old
       THEN (IF InSet = {} THEN pc' = "exit" /\ waitOn' = {}
             ELSE IF Running = {} THEN pc' = pc /\ waitOn' = waitOn   \* gather already done: no yield
             ELSE pc' = "wait" /\ waitOn' = InSet)
       ELSE (IF Running = {} THEN pc' = "exit" /\ waitOn' = {}
             ELSE pc' = "wait" /\ waitOn' = Running)

\* the await returns once everything it waits on has finished.
Wake == pc = "wait" /\ \A t \in waitOn : st[t] # "run" /\ pc' = "check" /\ waitOn' = {} /\ UNCHANGED st

\* event loop steps: only while drain is not running a step of its own.
Finish(t) == pc # "check" /\ st[t] = "run" /\ st' = [st EXCEPT ![t] = "done"] /\ UNCHANGED <<pc, waitOn>>
Callback(t) == pc # "check" /\ st[t] = "done" /\ st' = [st EXCEPT ![t] = "gone"] /\ UNCHANGED <<pc, waitOn>>

Next == Check \/ Wake \/ \E t \in T : Finish(t) \/ Callback(t)

Spec == Init /\ [][Next]_vars /\ WF_vars(Check) /\ WF_vars(Wake)
        /\ \A t \in T : WF_vars(Finish(t)) /\ WF_vars(Callback(t))

TypeOK == st \in [T -> {"run", "done", "gone"}] /\ pc \in {"check", "wait", "exit"} /\ waitOn \subseteq T

\* P-HOOKS-07 (safety): drain returns only when no hook is still running.
DrainedOnExit == pc = "exit" => Running = {}
\* P-HOOKS-07 (liveness): drain always returns.
DrainEnds == <>(pc = "exit")
=============================================================================
