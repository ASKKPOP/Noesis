--------------------------- MODULE BaseSkills ---------------------------
EXTENDS Naturals
CONSTANT N
Keys == 1..N
Profiles == [Keys -> {"missing", "enabled", "edited", "disabled"}]
VARIABLES before, skills, cursor, phase

Init == /\ skills \in Profiles
        /\ before = skills
        /\ cursor = 1
        /\ phase = "running"

Fill(v) == IF v = "missing" THEN "enabled" ELSE v

Step == /\ phase = "running" /\ cursor <= N
        /\ skills' = [skills EXCEPT ![cursor] = Fill(@)]
        /\ cursor' = cursor + 1
        /\ UNCHANGED <<before, phase>>

Retry == /\ phase = "running"
         /\ cursor' = 1
         /\ UNCHANGED <<before, skills, phase>>

Finish == /\ phase = "running" /\ cursor = N + 1
          /\ phase' = "first"
          /\ UNCHANGED <<before, skills, cursor>>

Edit == /\ phase # "running"
        /\ skills' \in Profiles
        /\ phase' = "edited"
        /\ UNCHANGED <<before, cursor>>

Reopen == /\ phase # "running"
          /\ before' = skills
          /\ phase' = "later"
          /\ UNCHANGED <<skills, cursor>>

Next == Step \/ Retry \/ Finish \/ Edit \/ Reopen

TypeOK == /\ skills \in Profiles /\ before \in Profiles
          /\ cursor \in 1..(N+1)
          /\ phase \in {"running", "first", "edited", "later"}

\* P-BASESKILL-01
FirstSeed == phase = "first" => \A i \in Keys :
    IF before[i] = "missing" THEN skills[i] = "enabled" ELSE skills[i] = before[i]

\* P-BASESKILL-02
KeepChoices == phase = "later" => skills = before
=========================================================================
