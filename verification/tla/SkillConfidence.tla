----------------------- MODULE SkillConfidence -----------------------
EXTENDS Naturals, Sequences, FiniteSets
CONSTANT MaxReports, MaxVersion
VARIABLES version, reports, wins, losses
vars == <<version, reports, wins, losses>>

Init == /\ version = 1 /\ reports = <<>> /\ wins = 0 /\ losses = 0
Report(ok) ==
    /\ Len(reports) < MaxReports
    /\ reports' = Append(reports, <<version, ok>>)
    /\ wins' = wins + (IF ok THEN 1 ELSE 0)
    /\ losses' = losses + (IF ok THEN 0 ELSE 1)
    /\ UNCHANGED version
Revise ==
    /\ version < MaxVersion
    /\ version' = version + 1
    /\ wins' = 0 /\ losses' = 0
    /\ UNCHANGED reports
ReadScore == UNCHANGED vars
Next == Revise \/ Report(TRUE) \/ Report(FALSE) \/ ReadScore
Spec == Init /\ [][Next]_vars

TypeOK == /\ version \in 1..MaxVersion
          /\ reports \in Seq((1..MaxVersion) \X BOOLEAN)
          /\ Len(reports) <= MaxReports
          /\ wins \in 0..MaxReports /\ losses \in 0..MaxReports
\* The integer 100 encodes None because populated scores are strictly smaller.
Absent == 100
Score == IF wins + losses = 0 THEN Absent
         ELSE (100 * (wins + 1)) \div (wins + losses + 2)
\* P-SKCONF-01. Independently re-count the immutable log and check floor bounds.
CurrentScore ==
    LET ids == {i \in DOMAIN reports : reports[i][1] = version}
        n == Cardinality(ids)
        s == Cardinality({i \in ids : reports[i][2]})
    IN IF n = 0 THEN Score = Absent
       ELSE /\ Score \in 0..99
            /\ Score * (n + 2) <= 100 * (s + 1)
            /\ 100 * (s + 1) < (Score + 1) * (n + 2)
======================================================================
