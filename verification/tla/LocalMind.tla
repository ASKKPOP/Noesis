----------------------------- MODULE LocalMind -----------------------------
(* A local Nous's mind on its own clock in the Rust Brain (port piece P4L step 2, D-MIND-10).
   brain-rs/server/src/tick.rs   Brain::tick (the body, then start_mind)
   brain-rs/server/src/mind.rs   planner_due, decision_due, reflection_due, start_mind, plan,
                                 decide, task_done, reflect
   brain-rs/server/src/store.rs  the goal ledger (add_tasks, mark_done, mark_attempt, next_task)
   Ticks arrive one at a time (P-QUIETTICK-02) with gaps; a step started by one tick may still be
   running when later ticks arrive; the model goes down and comes back at any time. The cooldowns
   are scaled down (PlanEvery, DecideEvery, ReflectEvery) to keep the state space small.
   P-LOCALMIND-01: a tick probes the model at most once, and only when a step is due; a failed
                   probe starts nothing.
   P-LOCALMIND-02: at most one planner-or-decision step and one reflection run at a time; the
                   planner and the decision never start on the same tick; the planner starts
                   only with a dry ledger; plans and decisions keep their spacing.
   P-LOCALMIND-03: a task's attempts never pass 3; it fails at the third; a done task stays done. *)
EXTENDS Integers, Sequences, FiniteSets

CONSTANTS MaxTick, MaxTasks, PlanEvery, DecideEvery, ReflectEvery, MaxAttempts

VARIABLES t, lastPlan, lastDec, counter,
          stepInflight, reflInflight,   \* the guards, as the code keeps them
          stepKind,                     \* the planner or decision step running ("none" when idle)
          running, reflRunning,         \* how many steps / reflections are running (ghosts)
          tasks,                        \* the ledger: <<[status, attempts]>>
          modelUp,
          probes, due,                  \* this tick's probes and whether a step was due (ghosts)
          plans, decisions,             \* ticks at which a planner / decision started (ghosts)
          bothStarted, planWithPending, \* ghosts: a tick started both; a plan started with pending work
          doneBefore                    \* ghost: tasks once done

vars == <<t, lastPlan, lastDec, counter, stepInflight, reflInflight, stepKind, running, reflRunning,
          tasks, modelUp, probes, due, plans, decisions, bothStarted, planWithPending, doneBefore>>

Never == -100

Init ==
    /\ t = 0
    /\ lastPlan = Never /\ lastDec = Never /\ counter = 0
    /\ stepInflight = FALSE /\ reflInflight = FALSE
    /\ stepKind = "none" /\ running = 0 /\ reflRunning = 0
    /\ tasks = <<>>
    /\ modelUp \in BOOLEAN
    /\ probes = 0 /\ due = FALSE
    /\ plans = {} /\ decisions = {}
    /\ bothStarted = FALSE /\ planWithPending = FALSE
    /\ doneBefore = {}

Pending == Cardinality({i \in DOMAIN tasks : tasks[i].status = "pending"})
NextPending == CHOOSE i \in DOMAIN tasks : tasks[i].status = "pending" /\ \A j \in DOMAIN tasks : tasks[j].status = "pending" => i <= j

\* One tick: the body, the dues (planner, else decision; then the reflection counter), one probe
\* when anything is due, the steps started when the model answered.
TickArrives ==
    \E g \in {1, 2} :
        LET n == t + g
            plan == ~stepInflight /\ n - lastPlan >= PlanEvery /\ Pending = 0
            decide == ~plan /\ ~stepInflight /\ n - lastDec >= DecideEvery
            c == counter + 1
            reflect == ~reflInflight /\ c >= ReflectEvery
            anyDue == plan \/ decide \/ reflect
            awake == anyDue /\ modelUp
        IN /\ n <= MaxTick
           /\ t' = n
           /\ due' = anyDue
           /\ probes' = IF anyDue THEN 1 ELSE 0
           /\ counter' = c
           /\ lastPlan' = IF awake /\ plan THEN n ELSE lastPlan
           /\ lastDec' = IF awake /\ ~plan /\ decide THEN n ELSE lastDec
           /\ stepInflight' = IF awake /\ (plan \/ decide) THEN TRUE ELSE stepInflight
           /\ stepKind' = IF awake /\ plan THEN "plan" ELSE IF awake /\ decide THEN "decide" ELSE stepKind
           /\ running' = IF awake /\ (plan \/ decide) THEN running + 1 ELSE running
           /\ reflInflight' = IF awake /\ reflect THEN TRUE ELSE reflInflight
           /\ reflRunning' = IF awake /\ reflect THEN reflRunning + 1 ELSE reflRunning
           /\ plans' = IF awake /\ plan THEN plans \cup {n} ELSE plans
           /\ decisions' = IF awake /\ ~plan /\ decide THEN decisions \cup {n} ELSE decisions
           /\ bothStarted' = (bothStarted \/ (awake /\ plan /\ decide))
           /\ planWithPending' = (planWithPending \/ (awake /\ plan /\ Pending > 0))
           /\ UNCHANGED <<tasks, modelUp, doneBefore>>

\* The planner's step ends: 0, 1 or 2 tasks added (never past MaxTasks).
FinishPlan ==
    /\ running > 0 /\ stepKind = "plan"
    /\ \E k \in 0..2 :
        /\ Len(tasks) + k <= MaxTasks
        /\ tasks' = tasks \o [i \in 1..k |-> [status |-> "pending", attempts |-> 0]]
    /\ running' = running - 1 /\ stepInflight' = FALSE /\ stepKind' = "none"
    /\ UNCHANGED <<t, lastPlan, lastDec, counter, reflInflight, reflRunning, modelUp, probes, due,
                   plans, decisions, bothStarted, planWithPending, doneBefore>>

\* The decision's step ends: the next pending task is done, tried once more, or untouched (another
\* action, an unreadable reply, a model failure).
FinishDecide ==
    /\ running > 0 /\ stepKind = "decide"
    /\ \/ /\ Pending = 0 /\ UNCHANGED <<tasks, doneBefore>>
       \/ /\ Pending > 0
          /\ LET i == NextPending IN
             \/ /\ tasks' = [tasks EXCEPT ![i].status = "done"]
                /\ doneBefore' = doneBefore \cup {i}
             \/ /\ LET a == tasks[i].attempts + 1 IN
                   tasks' = [tasks EXCEPT ![i] = [status |-> IF a >= MaxAttempts THEN "failed" ELSE "pending", attempts |-> a]]
                /\ UNCHANGED doneBefore
             \/ UNCHANGED <<tasks, doneBefore>>
    /\ running' = running - 1 /\ stepInflight' = FALSE /\ stepKind' = "none"
    /\ UNCHANGED <<t, lastPlan, lastDec, counter, reflInflight, reflRunning, modelUp, probes, due,
                   plans, decisions, bothStarted, planWithPending>>

\* A reflection ends, whatever its outcome: the counter starts again.
FinishReflection ==
    /\ reflRunning > 0
    /\ reflRunning' = reflRunning - 1 /\ reflInflight' = FALSE /\ counter' = 0
    /\ UNCHANGED <<t, lastPlan, lastDec, stepInflight, stepKind, running, tasks, modelUp, probes, due,
                   plans, decisions, bothStarted, planWithPending, doneBefore>>

ModelFlips ==
    /\ modelUp' = ~modelUp
    /\ UNCHANGED <<t, lastPlan, lastDec, counter, stepInflight, reflInflight, stepKind, running, reflRunning,
                   tasks, probes, due, plans, decisions, bothStarted, planWithPending, doneBefore>>

Next == TickArrives \/ FinishPlan \/ FinishDecide \/ FinishReflection \/ ModelFlips

Spec == Init /\ [][Next]_vars

TypeOK ==
    /\ t \in 0..MaxTick
    /\ stepInflight \in BOOLEAN /\ reflInflight \in BOOLEAN
    /\ stepKind \in {"none", "plan", "decide"}
    /\ probes \in 0..1
    /\ Len(tasks) <= MaxTasks

\* P-LOCALMIND-01
AtMostOneProbe == probes <= 1
ProbeOnlyWhenDue == probes = 1 => due

\* P-LOCALMIND-02
OneStepAtATime == running <= 1 /\ (running = 1 <=> stepInflight)
OneReflectionAtATime == reflRunning <= 1 /\ (reflRunning = 1 <=> reflInflight)
NeverBoth == ~bothStarted
PlanOnlyWhenDry == ~planWithPending
PlanSpacing == \A a, b \in plans : a # b => (a - b >= PlanEvery \/ b - a >= PlanEvery)
DecisionSpacing == \A a, b \in decisions : a # b => (a - b >= DecideEvery \/ b - a >= DecideEvery)

\* P-LOCALMIND-03
AttemptsBounded == \A i \in DOMAIN tasks : tasks[i].attempts <= MaxAttempts
FailsAtTheLast == \A i \in DOMAIN tasks : tasks[i].status = "failed" <=> tasks[i].attempts = MaxAttempts
DoneStaysDone == \A i \in doneBefore : tasks[i].status = "done"
=============================================================================
