------------------------ MODULE ProjectSchedule ------------------------
EXTENDS Naturals
CONSTANTS Days, MaxRevision, Workers
VARIABLES now, nextRun, active, head, result, pending
vars == <<now, nextRun, active, head, result, pending>>

\* Days start at 1. Zero means paused or no previous result.
Init == /\ now = 1 /\ nextRun = 0 /\ active = TRUE
        /\ head = 1 /\ result = 0 /\ pending = {}

ChangeSchedule(owner, rev, enable) ==
    /\ owner /\ active /\ rev = head
    /\ nextRun' = IF enable THEN IF nextRun = 0 THEN now ELSE nextRun ELSE 0
    /\ UNCHANGED <<now, active, head, result, pending>>

Due == nextRun # 0 /\ nextRun <= now /\ active

Scan(w) ==
    /\ nextRun # 0 /\ nextRun <= now /\ w \notin pending
    /\ pending' = pending \cup {w}
    /\ UNCHANGED <<now, nextRun, active, head, result>>

\* A scan gives no authority. The row lock serializes competing workers,
\* pausing, suspension and edits at this transaction boundary.
RunDueReviews(w) ==
    /\ w \in pending
    /\ pending' = pending \ {w}
    /\ IF Due
       THEN /\ nextRun' = nextRun + 7 * (1 + (now - nextRun) \div 7)
            /\ result' = head
       ELSE UNCHANGED <<nextRun, result>>
    /\ UNCHANGED <<now, active, head>>

Advance == /\ now' \in Days /\ now' > now
           /\ UNCHANGED <<nextRun, active, head, result, pending>>
SuspendOrRestore == /\ active' = ~active
                    /\ UNCHANGED <<now, nextRun, head, result, pending>>
Save == /\ active /\ head < MaxRevision /\ head' = head + 1
        /\ UNCHANGED <<now, nextRun, active, result, pending>>

Next == \/ Advance \/ SuspendOrRestore \/ Save
        \/ \E w \in Workers : Scan(w) \/ RunDueReviews(w)
        \/ \E a,b \in BOOLEAN, r \in 1..MaxRevision : ChangeSchedule(a,r,b)

\* At least one healthy worker eventually scans and processes a continuously due board.
Poll == \E w \in Workers : Scan(w) \/ RunDueReviews(w)
Spec == Init /\ [][Next]_vars /\ WF_vars(Poll)
TypeOK == /\ now \in Days /\ nextRun \in 0..(now + 7) /\ active \in BOOLEAN
          /\ head \in 1..MaxRevision /\ result \in 0..head /\ pending \subseteq Workers

\* P-GREV-01
SafeStep ==
    /\ (\A owner,enable \in BOOLEAN, rev \in 1..MaxRevision :
          ChangeSchedule(owner, rev, enable) =>
              /\ owner /\ active /\ rev = head /\ result' = result
              /\ IF enable THEN IF nextRun > 0 THEN nextRun' = nextRun ELSE nextRun' = now
                 ELSE nextRun' = 0)
    /\ (pending' \subseteq pending /\ pending' # pending =>
          IF nextRun > 0 /\ now >= nextRun /\ active
          THEN /\ result' = head /\ nextRun' \in (now + 1)..(now + 7)
               /\ (nextRun' - nextRun) % 7 = 0
          ELSE UNCHANGED <<result, nextRun>>)
ScheduleSafety == [][SafeStep]_vars
Progress == Due ~> ~Due
==========================================================================
