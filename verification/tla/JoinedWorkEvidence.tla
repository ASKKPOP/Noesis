------------------------ MODULE JoinedWorkEvidence ------------------------
EXTENDS Naturals
CONSTANTS Grids, MaxVersion
VARIABLES joined, version, evidence, pending, references, acknowledged, active
vars == <<joined, version, evidence, pending, references, acknowledged, active>>
Slots == Grids \X (1..MaxVersion)
Init == /\ joined \in Grids /\ version = 1
        /\ evidence = {} /\ pending = {} /\ references = {} /\ acknowledged = {} /\ active = TRUE

Read(grid, ok) ==
    /\ evidence' = IF grid = joined /\ ok THEN {<<grid, version>>} ELSE evidence
    /\ UNCHANGED <<joined, version, pending, references, acknowledged, active>>

ChangeCard ==
    /\ version < MaxVersion /\ version' = version + 1
    /\ UNCHANGED <<joined, evidence, pending, references, acknowledged, active>>

Post(grid) ==
    /\ active /\ grid = joined /\ <<grid, version>> \in evidence
    /\ pending' = pending \cup {<<grid, version>>}
    /\ references' = references \cup {<<grid, version>>}
    /\ UNCHANGED <<joined, version, evidence, acknowledged, active>>

Accept(grid, at, receipt) ==
    /\ grid = joined /\ at = version /\ <<grid, at>> \in pending /\ receipt = at + 1
    /\ acknowledged' = acknowledged \cup {<<grid, at, receipt>>}
    /\ UNCHANGED <<joined, version, evidence, pending, references, active>>

ChangeAuthority == /\ active' = ~active
                   /\ UNCHANGED <<joined, version, evidence, pending, references, acknowledged>>

Next == ChangeCard \/ ChangeAuthority
     \/ (\E g \in Grids : Post(g) \/ (\E ok \in BOOLEAN : Read(g, ok)))
     \/ (\E g \in Grids, v \in 1..MaxVersion, r \in 1..(MaxVersion + 1) : Accept(g, v, r))
Spec == Init /\ [][Next]_vars

TypeOK == /\ joined \in Grids /\ version \in 1..MaxVersion
          /\ active \in BOOLEAN
          /\ evidence \subseteq Slots /\ pending \subseteq Slots /\ references \subseteq Slots /\ acknowledged \subseteq Grids \X (1..MaxVersion) \X (1..(MaxVersion + 1))
\* P-JOINWORK-01
OnlyEvidence ==
    \A g \in Grids : Post(g) => active /\ g = joined /\ <<g, version>> \in evidence
RequiresEvidence == [][OnlyEvidence]_vars

\* P-JOINWORK-02
OnlyJoinedReceipt ==
    \A r \in acknowledged : /\ <<r[1], r[2]>> \in pending
                            /\ r[1] = joined /\ r[3] = r[2] + 1
\* P-JOINWORK-03
ProgressReferences == pending \subseteq references
=============================================================================
