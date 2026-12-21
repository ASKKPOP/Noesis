---------------------------- MODULE H4AuditRecovery ----------------------------
EXTENDS Naturals
VARIABLES proof, phase, correlated, memoryEvent, durableCount, barrier, laterMemory, laterDurable, authorized
vars == <<proof,phase,correlated,memoryEvent,durableCount,barrier,laterMemory,laterDurable,authorized>>
Init == /\ proof \in BOOLEAN /\ phase \in {"empty","reserved"} /\ correlated = FALSE
        /\ memoryEvent = FALSE /\ durableCount = 0 /\ barrier = FALSE
        /\ laterMemory = FALSE /\ laterDurable = FALSE /\ authorized = (phase = "empty")
ProofToggle == /\ proof' = ~proof /\ UNCHANGED <<phase,correlated,memoryEvent,durableCount,barrier,laterMemory,laterDurable,authorized>>
Claim == /\ phase="empty" /\ proof /\ phase'="claimed" /\ authorized'=proof
         /\ UNCHANGED <<proof,correlated,memoryEvent,durableCount,barrier,laterMemory,laterDurable>>
Reserve == /\ phase="claimed" /\ authorized /\ phase'="reserved" /\ correlated'=TRUE
           /\ UNCHANGED <<proof,memoryEvent,durableCount,barrier,laterMemory,laterDurable,authorized>>
Append == /\ phase="reserved" /\ correlated /\ ~memoryEvent /\ durableCount=0 /\ ~laterDurable
          /\ memoryEvent'=TRUE /\ barrier'=TRUE /\ UNCHANGED <<proof,phase,correlated,durableCount,laterMemory,laterDurable,authorized>>
Persist == /\ memoryEvent /\ correlated /\ barrier /\ durableCount'=1 /\ barrier'=FALSE
           /\ UNCHANGED <<proof,phase,correlated,memoryEvent,laterMemory,laterDurable,authorized>>
LaterAppend == /\ memoryEvent /\ ~laterMemory /\ laterMemory'=TRUE
               /\ UNCHANGED <<proof,phase,correlated,memoryEvent,durableCount,barrier,laterDurable,authorized>>
LaterPersist == /\ laterMemory /\ ~laterDurable /\ ~barrier /\ durableCount=1 /\ laterDurable'=TRUE
                /\ UNCHANGED <<proof,phase,correlated,memoryEvent,durableCount,barrier,laterMemory,authorized>>
Crash == /\ memoryEvent'=(durableCount=1) /\ barrier'=FALSE /\ laterMemory'=laterDurable
         /\ UNCHANGED <<proof,phase,correlated,durableCount,laterDurable,authorized>>
Link == /\ phase="reserved" /\ correlated /\ durableCount=1 /\ phase'="completed"
        /\ UNCHANGED <<proof,correlated,memoryEvent,durableCount,barrier,laterMemory,laterDurable,authorized>>
Next == ProofToggle \/ Claim \/ Reserve \/ Append \/ Persist \/ LaterAppend \/ LaterPersist \/ Crash \/ Link \/ UNCHANGED vars
Spec == Init /\ [][Next]_vars
TypeOK == /\ proof \in BOOLEAN /\ phase \in {"empty","claimed","reserved","completed"}
          /\ correlated \in BOOLEAN /\ memoryEvent \in BOOLEAN /\ durableCount \in 0..1 /\ barrier \in BOOLEAN
          /\ laterMemory \in BOOLEAN /\ laterDurable \in BOOLEAN /\ authorized \in BOOLEAN
(* P-H4AUDIT-01 *)
Unique == /\ durableCount<=1 /\ (phase="completed" => correlated /\ durableCount=1)
          /\ (~correlated => durableCount=0 /\ ~memoryEvent)
(* P-H4AUDIT-02 *)
NoOvertake == /\ (laterDurable => durableCount=1) /\ (barrier => memoryEvent /\ durableCount=0)
(* P-H4AUDIT-03 *)
ClaimAuthority == /\ (phase="claimed" => authorized) /\ (correlated => authorized)
=============================================================================
