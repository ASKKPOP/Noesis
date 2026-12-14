------------------------ MODULE NousAutomaticDefault ------------------------
EXTENDS Naturals

CONSTANT MaxRevision
VARIABLES row, before, available, action
vars == <<row, before, available, action>>

Modes == {"automatic", "confirm", "orders"}
ResearchModes == {"unset", "denied", "granted"}
Policies == [mode : Modes, configured : BOOLEAN, revision : 0..MaxRevision,
             paused : BOOLEAN, research : ResearchModes, topic : BOOLEAN,
             approval : BOOLEAN, order : BOOLEAN]

Fresh == [mode |-> "automatic", configured |-> TRUE, revision |-> 0,
          paused |-> FALSE, research |-> "unset", topic |-> FALSE,
          approval |-> FALSE, order |-> FALSE]

IsAutomatic(p) == p.mode = "automatic" /\ p.configured /\ ~p.approval /\ ~p.order

Migrate(p) == [p EXCEPT !.mode = "automatic", !.configured = TRUE,
                       !.revision = @ + 1, !.approval = FALSE, !.order = FALSE]

Init ==
    /\ row \in Policies
    /\ before = row
    /\ available = FALSE
    /\ action = "initial"

Open ==
    /\ before' = row
    /\ action' = "open"
    /\ IF IsAutomatic(row) THEN /\ row' = row /\ available' = TRUE
       ELSE IF row.revision = MaxRevision THEN /\ row' = row /\ available' = FALSE
       ELSE /\ row' = Migrate(row) /\ available' = TRUE

Create ==
    /\ before' = row
    /\ row' = Fresh
    /\ available' = TRUE
    /\ action' = "create"

SetPause(revision, flag) ==
    /\ available
    /\ before' = row
    /\ UNCHANGED available
    /\ IF revision = row.revision /\ row.revision < MaxRevision THEN
          /\ row' = [row EXCEPT !.paused = flag, !.revision = @ + 1,
                               !.approval = FALSE, !.order = FALSE]
          /\ action' = "pause"
       ELSE /\ row' = row /\ action' = "reject"

SelectManual ==
    /\ available
    /\ before' = row
    /\ UNCHANGED <<row, available>>
    /\ action' = "reject"

Next == Open \/ Create \/ SelectManual \/
    (\E revision \in 0..MaxRevision, flag \in BOOLEAN : SetPause(revision, flag))

Spec == Init /\ [][Next]_vars

TypeOK == row \in Policies /\ before \in Policies /\ available \in BOOLEAN

\* P-NAUTO-09
AvailableIsAutomatic == available => IsAutomatic(row)
NewProfileStartsAutomatic == action = "create" => row = Fresh
PreservesIndependentPreferences == action = "open" =>
    /\ row.paused = before.paused /\ row.research = before.research /\ row.topic = before.topic
ReopeningLeavesAutomaticPolicy == action = "open" /\ IsAutomatic(before) => row = before
FencesLegacyAuthority == action = "open" /\ ~IsAutomatic(before) /\ available =>
    /\ row.revision = before.revision + 1
    /\ ~row.approval /\ ~row.order
UnreadableRevisionFailsClosed == action = "open" /\ ~IsAutomatic(before) /\ before.revision = MaxRevision =>
    ~available /\ row = before
RejectedChangeLeavesState == action = "reject" => row = before
=============================================================================
