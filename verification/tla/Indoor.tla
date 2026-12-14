----------------------------- MODULE Indoor -----------------------------
EXTENDS Integers, Sequences
CONSTANT Last
Nodes == 0..Last
PlayEvent == -1
PauseEvent == -2
TickEvent == -3
VARIABLES path, running, before, wasRunning, event
vars == <<path, running, before, wasRunning, event>>

\* A straight corridor, with Last+1 representing an unknown destination.
Route(a, b) == IF a <= b THEN [i \in 1..(b-a+1) |-> a+i-1]
               ELSE [i \in 1..(a-b+1) |-> a-i+1]
Init == /\ path = <<0>> /\ running = FALSE
        /\ before = path /\ wasRunning = running /\ event = PauseEvent

Select(d) == /\ event' = d
             /\ IF d \in Nodes
                THEN /\ path' = Route(Head(path), d) /\ running' = FALSE
                ELSE UNCHANGED <<path, running>>
Play == /\ event' = PlayEvent /\ UNCHANGED path /\ running' = (Len(path) > 1)
Pause == /\ event' = PauseEvent /\ UNCHANGED path /\ running' = FALSE
Tick == /\ event' = TickEvent
        /\ IF running THEN /\ path' = Tail(path) /\ running' = (Len(path') > 1)
           ELSE UNCHANGED <<path, running>>
Remember == /\ before' = path /\ wasRunning' = running
Next == /\ Remember
        /\ (Play \/ Pause \/ Tick \/ (\E d \in 0..(Last+1) : Select(d)))

TypeOK == /\ path \in Seq(Nodes) /\ Len(path) \in 1..(Last+1)
          /\ running \in BOOLEAN /\ before \in Seq(Nodes) /\ wasRunning \in BOOLEAN
          /\ event \in (-3)..(Last+1)

\* P-INDOOR-01
Preview == /\ \A i \in 2..Len(path) : path[i] - path[i-1] \in {-1,1}
           /\ IF event \in Nodes
              THEN /\ Head(path) = Head(before) /\ path[Len(path)] = event /\ ~running
              ELSE event = Last+1 => <<path,running>> = <<before,wasRunning>>

\* P-INDOOR-02
Movement == /\ running => Len(path) > 1
            /\ event = PlayEvent => path = before /\ running = (Len(path) > 1)
            /\ event = PauseEvent => path = before /\ ~running
            /\ IF event = TickEvent /\ wasRunning
               THEN /\ path = Tail(before) /\ running = (Len(before) > 2)
               ELSE Head(path) = Head(before)
            /\ event = TickEvent /\ ~wasRunning => path = before /\ ~running

\* A continuously running route gets ticks. Selecting or pausing interrupts it.
Spec == Init /\ [][Next]_vars /\ WF_vars(Tick /\ Remember)
Stops == running ~> ~running
=========================================================================
