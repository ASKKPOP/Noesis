------------------------ MODULE StationNavigation ------------------------
EXTENDS Integers, Sequences
CONSTANT BypassCosts
VARIABLES bypass, path, running, before, wasRunning, event, id
vars == <<bypass, path, running, before, wasRunning, event, id>>

\* Doors 0 and 4 flank the 1-2-3 corridor. Edge 1-3 may be cheaper, tied
\* or longer than walking through 2. Door 5 is on a disconnected island
\* with junction 6. IDs 7,8,9 are closed, unpublished and unknown.
Rooms == {0,4,5}
Nodes == 0..6
Ids == 0..9
Edge(x,y) == (x \in 0..4 /\ y \in 0..4 /\ x-y \in {-1,1})
             \/ {x,y} = {1,3} \/ {x,y} = {5,6}
Weight(x,y) == IF {x,y} = {1,3} THEN bypass ELSE 1

RECURSIVE Paths(_,_,_)
Paths(a,d,left) ==
    IF a = d THEN {<<a>>}
    ELSE UNION { {<<a>> \o p : p \in Paths(b,d,left \ {b})}
                 : b \in {v \in left : Edge(a,v)} }

RECURSIVE Cost(_)
Cost(p) == IF Len(p) < 2 THEN 0 ELSE Weight(p[1],p[2]) + Cost(Tail(p))
Routes(a,d) == IF d \in Rooms THEN Paths(a,d,Nodes \ {a}) ELSE {}
Best(ps) == CHOOSE p \in ps : \A q \in ps : Cost(p) <= Cost(q)

Init == /\ bypass \in BypassCosts
        /\ path = <<0>> /\ running = FALSE
        /\ before = path /\ wasRunning = running /\ event = "pause" /\ id = 0

Select(d) ==
    /\ event' = "select" /\ id' = d
    /\ LET ps == Routes(Head(path),d)
       IN IF ps = {} THEN UNCHANGED <<path,running>>
          ELSE /\ path' = Best(ps) /\ running' = FALSE

Start(d) ==
    /\ event' = "start" /\ id' = d
    /\ IF Routes(0,d) = {} THEN UNCHANGED <<path,running>>
       ELSE /\ path' = <<d>> /\ running' = FALSE

Play == /\ event' = "play" /\ id' = 0 /\ UNCHANGED path /\ running' = (Len(path) > 1)
Pause == /\ event' = "pause" /\ id' = 0 /\ UNCHANGED path /\ running' = FALSE
Tick == /\ event' = "tick" /\ id' = 0
        /\ IF running THEN /\ path' = Tail(path) /\ running' = (Len(path') > 1)
           ELSE UNCHANGED <<path,running>>
Remember == /\ UNCHANGED bypass /\ before' = path /\ wasRunning' = running
Next == /\ Remember
        /\ (Play \/ Pause \/ Tick \/ (\E d \in Ids : Select(d) \/ Start(d)))

TypeOK == /\ path \in Seq(Nodes) /\ Len(path) \in 1..5
          /\ running \in BOOLEAN /\ before \in Seq(Nodes) /\ wasRunning \in BOOLEAN
          /\ event \in {"select","start","play","pause","tick"} /\ id \in Ids
          /\ bypass \in BypassCosts

\* Independent oracle: a trip to either end can save one unit iff the
\* bypass costs one and the trip spans both junctions.
Distance(x,d) ==
    LET straight == IF d = 0 THEN x ELSE 4-x
    IN IF bypass = 1 /\ straight >= 3 THEN straight - 1 ELSE straight
Unchanged == <<path,running>> = <<before,wasRunning>>

\* P-STATION-01
Preview == /\ \A i \in 2..Len(path) : Edge(path[i-1],path[i])
           /\ event = "select" =>
               IF id \in {0,4}
               THEN /\ Head(path) = Head(before) /\ path[Len(path)] = id /\ ~running
                    /\ Cost(path) = Distance(Head(before),id)
               ELSE Unchanged

\* P-STATION-02
Movement == /\ running => Len(path) > 1
            /\ event = "play" => path = before /\ running = (Len(before) > 1)
            /\ event = "pause" => path = before /\ ~running
            /\ event = "tick" =>
                IF wasRunning THEN path = Tail(before) /\ running = (Len(before) > 2)
                ELSE Unchanged
            /\ event = "start" =>
                IF id \in {0,4} THEN path = <<id>> /\ ~running ELSE Unchanged

\* P-STATION-03
Access == /\ \A i \in 1..Len(path) : path[i] \in 0..4
          /\ \A i \in 2..(Len(path)-1) : path[i] \notin Rooms
          /\ \A d \in {5,7,8,9} : Routes(Head(path),d) = {}

\* During uninterrupted playback a tick must eventually occur.
Spec == Init /\ [][Next]_vars /\ WF_vars(Tick /\ Remember)
Stops == running ~> ~running
=========================================================================
