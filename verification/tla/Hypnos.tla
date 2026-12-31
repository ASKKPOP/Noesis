--------------------------- MODULE Hypnos ---------------------------
EXTENDS Naturals, FiniteSets
CONSTANTS Rows, Wins, Window
VARIABLES live, snapshot, summary
vars == <<live, snapshot, summary>>

\* Each position represents a distinct source row. Key 0 is foreign,
\* 1 and 2 are versions of one owned skill, and 3 is a task.
Keys == <<1, 1, 1, 2, 3, 3, 0>>
Outcomes == [i \in Rows |-> i \in Wins]
Groups == {1, 2, 3}
\* Larger source IDs are newer. Tasks and skill reports have separate caps.
Windowed(s) == {i \in s : Keys[i] # 0 /\
    Cardinality({j \in s : j > i /\ Keys[j] # 0 /\ (Keys[j] = 3 <=> Keys[i] = 3)}) < Window}
Count(s, k, result) ==
    Cardinality({i \in s : Keys[i] = k /\ Outcomes[i] = result})
Summarize(s) == [k \in Groups |->
    LET wins == Count(s, k, TRUE)
        losses == Count(s, k, FALSE)
    IN [successes |-> wins, failures |-> losses, mixed |-> wins > 0 /\ losses > 0]]
Init == /\ live = {} /\ snapshot = {} /\ summary = Summarize({})
Record(i) == /\ live' = live \cup {i} /\ UNCHANGED <<snapshot, summary>>
Delete(i) == /\ live' = live \ {i} /\ UNCHANGED <<snapshot, summary>>
Consolidate == /\ snapshot' = live /\ UNCHANGED live
               /\ summary' = Summarize(Windowed(live))
Next == Consolidate \/ (\E i \in Rows : Record(i) \/ Delete(i))
Spec == Init /\ [][Next]_vars
TypeOK == /\ live \subseteq Rows /\ snapshot \subseteq Rows
          /\ summary \in [Groups -> [successes: 0..Cardinality(Rows),
                                      failures: 0..Cardinality(Rows), mixed: BOOLEAN]]
\* P-HYPNOS-01. Check every saved aggregate against its last committed source set.
Exact == \A k \in Groups :
    LET bucket == IF k = 3 THEN {5, 6} ELSE {1, 2, 3, 4}
        newer(i) == {j \in snapshot \cap bucket : j > i}
        source == {i \in snapshot : Keys[i] = k /\ Cardinality(newer(i)) < Window}
        wins == {i \in source : Outcomes[i]}
        losses == source \ wins
    IN /\ summary[k].successes = Cardinality(wins)
       /\ summary[k].failures = Cardinality(losses)
       /\ (summary[k].mixed <=> wins # {} /\ losses # {})
=====================================================================
