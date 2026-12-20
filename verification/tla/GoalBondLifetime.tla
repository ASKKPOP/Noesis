---------------------------- MODULE GoalBondLifetime ----------------------------
EXTENDS Integers
VARIABLES offset, execution, appendBoot, duration, dutyBoot, assessment, mapped, active, required, assessed, requestTick, evidenceTick, commitTick, settled
vars == <<offset,execution,appendBoot,duration,dutyBoot,assessment,mapped,active,required,assessed,requestTick,evidenceTick,commitTick,settled>>
Init == /\ offset \in {0, 100, 1051200}
        /\ execution \in {0,1,2,4}
        /\ appendBoot \in {1,2,3}
        /\ duration \in {0,1,3}
        /\ dutyBoot \in {0,1,59,60,61,120}
        /\ assessment \in BOOLEAN
        /\ mapped = -1
        /\ active = TRUE
        /\ required = FALSE
        /\ assessed = FALSE
        /\ requestTick = 10
        /\ evidenceTick \in {10,11}
        /\ commitTick \in {10,11,12}
        /\ settled = FALSE
Valid == execution >= 1 /\ execution <= appendBoot
Round == dutyBoot > 0 /\ dutyBoot % 60 = 0
Assess == /\ ~assessed
          /\ mapped' = IF Valid THEN offset + execution ELSE -1
          /\ active' = IF Valid THEN (offset + appendBoot) - (offset + execution) < duration ELSE TRUE
          /\ required' = (Round \/ assessment)
          /\ assessed' = TRUE
          /\ settled' = (requestTick = evidenceTick /\ requestTick = commitTick)
          /\ UNCHANGED <<offset,execution,appendBoot,duration,dutyBoot,assessment,requestTick,evidenceTick,commitTick>>
Next == Assess
Spec == Init /\ [][Next]_vars
\* P-GOALBONDCLK-01
ClockSafe == assessed => IF Valid THEN mapped = offset + execution /\ (active <=> appendBoot - execution < duration) ELSE active /\ mapped = -1
\* P-GOALBONDCLK-02
PartialPeriod == assessed => (required <=> (Round \/ assessment))
\* P-GOALBONDCLK-03
FreshCommit == settled => requestTick = evidenceTick /\ requestTick = commitTick
===============================================================================
