--------------------------- MODULE RoomRouting ---------------------------
EXTENDS Integers, Sequences
CONSTANTS Cols, Rows, MaxLength
VARIABLES walls, route, distance, metres, running, before, event, amount
vars == <<walls,route,distance,metres,running,before,event,amount>>
Cells == 0..(Cols*Rows-1)
X(c) == c % Cols
Y(c) == c \div Cols
Abs(n) == IF n < 0 THEN -n ELSE n
DX(a,b) == Abs(X(a)-X(b))
DY(a,b) == Abs(Y(a)-Y(b))
\* Horizontal steps cost two units, vertical steps one.
H(a,b) == 2*DX(a,b) + DY(a,b)
Adjacent(a,b) == DX(a,b) + DY(a,b) = 1
Last(p) == p[Len(p)]
RECURSIVE Cost(_)
Cost(p) == IF Len(p) <= 1 THEN 0 ELSE H(p[1],p[2])+Cost(Tail(p))

\* Snap from opposite corners to nearest free cell centres.
D(a,b) == 4*DX(a,b)*DX(a,b) + DY(a,b)*DY(a,b)
Snap(a,free) == CHOOSE c \in free : \A b \in free : D(a,c) <= D(a,b)

\* A* frontier stores paths. Closing a cell removes its other queued paths.
RECURSIVE Search(_,_,_)
Search(q,left,d) ==
    IF q = {} THEN <<>>
    ELSE LET p == CHOOSE r \in q : \A s \in q : Cost(r)+H(Last(r),d) <= Cost(s)+H(Last(s),d)
             a == Last(p)
             more == {Append(p,b) : b \in {c \in left : Adjacent(a,c)}}
         IN IF a = d THEN p ELSE Search({r \in q : Last(r) # a} \cup more,left \ {a},d)

\* Independent exhaustive reference over simple walks.
RECURSIVE Paths(_,_,_)
Paths(a,d,left) ==
    IF a = d THEN {<<a>>}
    ELSE UNION {{<<a>> \o p : p \in Paths(b,d,left \ {b})}
                 : b \in {c \in left : Adjacent(a,c)}}
Free == Cells \ walls
Start == Snap(0,Free)
Goal == Snap(Cols*Rows-1,Free)

Init == /\ walls \in SUBSET Cells
        /\ route = (IF Free = {} THEN <<>> ELSE Search({<<Start>>},Free,Goal))
        /\ distance = 0 /\ metres = 0 /\ running = FALSE
        /\ before = <<0,0,FALSE>> /\ event = "floor" /\ amount = 0

Select(n) == /\ event' = "select" /\ amount' = n
             /\ IF n < 0 THEN UNCHANGED <<distance,metres,running>>
                ELSE /\ metres' = n /\ distance' = 0 /\ running' = FALSE
Clear == /\ event' = "clear" /\ amount' = 0
         /\ distance' = 0 /\ metres' = 0 /\ running' = FALSE
Play == /\ event' = "play" /\ amount' = 0
        /\ UNCHANGED <<distance,metres>> /\ running' = (distance < metres)
Pause == /\ event' = "pause" /\ amount' = 0
         /\ UNCHANGED <<distance,metres>> /\ running' = FALSE
Tick(n) == /\ event' = "tick" /\ amount' = n /\ UNCHANGED metres
           /\ IF running /\ n > 0
              THEN /\ distance' = (IF distance+n < metres THEN distance+n ELSE metres)
                   /\ running' = (distance' < metres)
              ELSE UNCHANGED <<distance,running>>

\* Once the raster is checked the controller only sees a length. Collapse
\* equivalent floors before exploring every sequence of playback actions.
Remember == /\ before' = <<distance,metres,running>>
            /\ walls' = {} /\ route' = <<>>
Next == /\ Remember
        /\ (Clear \/ Play \/ Pause \/ (\E n \in -1..MaxLength : Select(n) \/ Tick(n)))

TypeOK == /\ walls \subseteq Cells /\ route \in Seq(Cells)
          /\ distance \in 0..MaxLength /\ metres \in 0..MaxLength /\ running \in BOOLEAN
          /\ before \in (0..MaxLength) \X (0..MaxLength) \X BOOLEAN
          /\ event \in {"floor","select","clear","play","pause","tick"}
          /\ amount \in -1..MaxLength

\* P-ROOM-01
Shortest == (event = "floor" /\ Free # {}) =>
             LET paths == Paths(Start,Goal,Free \ {Start})
             IN IF paths = {} THEN route = <<>>
                ELSE /\ route \in paths
                     /\ \A p \in paths : Cost(route) <= Cost(p)
                     /\ \A i \in 2..Len(route) : Adjacent(route[i-1],route[i])

\* P-ROOM-02 Every subset of cells is a possible post-rasterization mask.
Raster == event = "floor" =>
          /\ \A i \in 1..Len(route) : route[i] \in Free /\ X(route[i]) < Cols /\ Y(route[i]) < Rows
          /\ IF Free = {} THEN route = <<>> ELSE Start \in Free /\ Goal \in Free

\* P-ROOM-03
Progress == /\ distance <= metres /\ (running => distance < metres)
            /\ event = "play" => <<distance,metres,running>> = <<before[1],before[2],before[1]<before[2]>>
            /\ event = "pause" => <<distance,metres,running>> = <<before[1],before[2],FALSE>>
            /\ event = "clear" => <<distance,metres,running>> = <<0,0,FALSE>>
            /\ event = "select" => <<distance,metres,running>> =
                (IF amount < 0 THEN before ELSE <<0,amount,FALSE>>)
            /\ event = "tick" =>
                IF before[3] /\ amount > 0
                THEN /\ metres = before[2] /\ distance > before[1]
                     /\ distance = before[1]+amount \/ (distance = metres /\ before[1]+amount >= metres)
                     /\ running = (distance < metres)
                ELSE <<distance,metres,running>> = before

\* Uninterrupted playback receives positive ticks under weak fairness.
Spec == Init /\ [][Next]_vars /\ WF_vars(Remember /\ (\E n \in 1..MaxLength : Tick(n)))
Stops == running ~> ~running
=========================================================================
