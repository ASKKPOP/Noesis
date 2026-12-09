---------------------------- MODULE FailedLesson ----------------------------
(* What a failed task leaves behind in a Nous's mind (Rust Brain and Python Brain alike).
   brain-rs/server/src/mind.rs   finish_decision (work_task), task_done, task_attempted,
                                 reflection_due, start_mind (the reflection and its reset)
   brain-rs/server/src/store.rs  add_tasks, next_task, mark_attempt (fails a task at the 3rd)
   brain/src/noesis_brain/rpc/handler.py  _run_decision_cycle, record_task_outcome,
                                 _should_run_reflection_cycle, _run_reflection_cycle
   A decision works the goal's oldest pending task: it finishes it, or it is one more attempt.
   A reflection starts on a tick when it is due (3 failures, or its tick interval, which is left
   free here) and none is running; it runs in the background while decisions go on, and when it
   ends the count of failures is reset, whatever happened meanwhile.
   P-LOCALMIND-06: every task that reaches "failed" leaves exactly one lesson naming it, and no
                   other task leaves one.
   P-LOCALMIND-07: the count of failures since the last reflection rises by one when a task
                   fails and by nothing otherwise; at 3 the next tick starts a reflection; when it
                   ends the count is 0. *)
EXTENDS Integers, FiniteSets

CONSTANTS MaxTasks, MaxAttempts, ReflectAfter

VARIABLES tasks,        \* the ledger: index -> [status, attempts]
          n,            \* how many tasks the planner has added
          lessons,      \* index -> how many "Lesson: failed '<task>'" memories name it
          failed,       \* Mind.failed_since_reflection
          reflInflight, \* Brain.reflection_inflight
          counted,      \* ghost: index -> it failed since the last reflection ended
          missed        \* ghost: a tick found 3 failures, no reflection running, and started none

vars == <<tasks, n, lessons, failed, reflInflight, counted, missed>>
Idx == 1..MaxTasks

Init ==
    /\ tasks = [i \in Idx |-> [status |-> "none", attempts |-> 0]]
    /\ n = 0
    /\ lessons = [i \in Idx |-> 0]
    /\ failed = 0
    /\ reflInflight = FALSE
    /\ counted = [i \in Idx |-> FALSE]
    /\ missed = FALSE

\* store::add_tasks: one more pending task on the goal's ledger.
AddTasks ==
    /\ n < MaxTasks
    /\ n' = n + 1
    /\ tasks' = [tasks EXCEPT ![n + 1] = [status |-> "pending", attempts |-> 0]]
    /\ UNCHANGED <<lessons, failed, reflInflight, counted, missed>>

\* store::next_task: the oldest pending task.
Next1 == {i \in 1..n : tasks[i].status = "pending" /\ \A j \in 1..(i - 1) : tasks[j].status # "pending"}

\* task_done: `completed` is exactly true.
TaskDone ==
    \E i \in Next1 :
        /\ tasks' = [tasks EXCEPT ![i].status = "done"]
        /\ UNCHANGED <<n, lessons, failed, reflInflight, counted, missed>>

\* task_attempted: one more attempt; the one that fails the task keeps a lesson and counts.
TaskAttempted ==
    \E i \in Next1 :
        LET a == tasks[i].attempts + 1
            fails == a >= MaxAttempts
        IN /\ tasks' = [tasks EXCEPT ![i] = [status |-> IF fails THEN "failed" ELSE "pending", attempts |-> a]]
           /\ lessons' = IF fails THEN [lessons EXCEPT ![i] = @ + 1] ELSE lessons
           /\ failed' = IF fails THEN failed + 1 ELSE failed
           /\ counted' = IF fails THEN [counted EXCEPT ![i] = TRUE] ELSE counted
           /\ UNCHANGED <<n, reflInflight, missed>>

\* A tick: start_mind starts the reflection when reflection_due; the interval may also make it due.
Tick ==
    \E interval \in BOOLEAN :
        LET due == ~reflInflight /\ (failed >= ReflectAfter \/ interval)
        IN /\ reflInflight' = (reflInflight \/ due)
           /\ missed' = (missed \/ (~reflInflight /\ failed >= ReflectAfter /\ ~reflInflight'))
           /\ UNCHANGED <<tasks, n, lessons, failed, counted>>

\* The reflection ends, whatever its outcome: the counts reset.
ReflectionEnds ==
    /\ reflInflight
    /\ reflInflight' = FALSE
    /\ failed' = 0
    /\ counted' = [i \in Idx |-> FALSE]
    /\ UNCHANGED <<tasks, n, lessons, missed>>

Next == AddTasks \/ TaskDone \/ TaskAttempted \/ Tick \/ ReflectionEnds

Spec == Init /\ [][Next]_vars /\ WF_vars(Tick) /\ WF_vars(ReflectionEnds)

TypeOK ==
    /\ tasks \in [Idx -> [status : {"none", "pending", "done", "failed"}, attempts : 0..MaxAttempts]]
    /\ n \in 0..MaxTasks
    /\ lessons \in [Idx -> Nat]
    /\ failed \in 0..MaxTasks
    /\ reflInflight \in BOOLEAN
    /\ counted \in [Idx -> BOOLEAN]
    /\ missed \in BOOLEAN

\* P-LOCALMIND-06
OneLessonPerFailedTask == \A i \in Idx : lessons[i] = IF tasks[i].status = "failed" THEN 1 ELSE 0

\* P-LOCALMIND-07: the count is exactly the tasks that failed since the last reflection ended.
CountIsFailuresSinceReflection == failed = Cardinality({i \in Idx : counted[i]})
CountedOnlyFailed == \A i \in Idx : counted[i] => tasks[i].status = "failed"
NoMissedReflection == ~missed

\* P-LOCALMIND-07: three failures bring a reflection, and its end the count back to 0.
FailuresReflected == (failed >= ReflectAfter) ~> (failed = 0)
=============================================================================
