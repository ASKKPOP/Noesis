----------------------- MODULE ProjectScheduleRevision -----------------------
EXTENDS Naturals, Sequences
CONSTANTS Actors, MaxRevision
VARIABLES revision, reviewed, expected, commits
vars == <<revision, reviewed, expected, commits>>

Init == /\ revision = 0 /\ reviewed = FALSE
        /\ expected = [a \in Actors |-> 0] /\ commits = <<>>

ReadSchedule(a) ==
    /\ expected' = [expected EXCEPT ![a] = revision]
    /\ UNCHANGED <<revision, reviewed, commits>>

ChangeSchedule(a) ==
    /\ revision < MaxRevision /\ expected[a] = revision
    /\ revision' = revision + 1 /\ reviewed' = FALSE
    /\ commits' = Append(commits, expected[a])
    /\ UNCHANGED expected

FinalReview ==
    /\ revision > 0 /\ ~reviewed /\ reviewed' = TRUE
    /\ UNCHANGED <<revision, expected, commits>>

Next == FinalReview \/ \E a \in Actors : ReadSchedule(a) \/ ChangeSchedule(a)
Spec == Init /\ [][Next]_vars

TypeOK == /\ revision \in 0..MaxRevision /\ reviewed \in BOOLEAN
          /\ expected \in [Actors -> 0..MaxRevision] /\ commits \in Seq(0..MaxRevision)

\* P-GEND-04. Workers can finish after a configuration command, while either
\* client still holds the precondition of that command.
CurrentOnce ==
    /\ Len(commits) = revision
    /\ \A i \in 1..Len(commits) : commits[i] = i - 1
=============================================================================
