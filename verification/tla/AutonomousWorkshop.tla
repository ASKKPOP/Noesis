-------------------- MODULE AutonomousWorkshop --------------------
EXTENDS Naturals, FiniteSets
CONSTANT Policies, Ids, Rounds
VARIABLES policy, active, spent, pairs, boot
ledger == <<policy, active, spent, pairs>>
vars == <<ledger, boot>>
PolicyIds == 1..Policies
PlanIds == 1..Ids
Requests == [policy: PolicyIds, scopeMatches: BOOLEAN, movement: PlanIds, physics: PlanIds]
Moves == {r.movement : r \in pairs}
Checks == {r.physics : r \in pairs}

Init == /\ policy = 1 /\ active = TRUE /\ boot = FALSE
        /\ spent = [i \in PolicyIds |-> 0] /\ pairs = {}
Revoke == /\ active /\ active' = FALSE
          /\ UNCHANGED <<policy, spent, pairs, boot>>
Replace == /\ policy < Policies /\ policy' = policy + 1 /\ active' = TRUE
           /\ UNCHANGED <<spent, pairs, boot>>
Restart == /\ boot' = ~boot /\ UNCHANGED ledger

\* Transactions serialize at commit. A request can belong to a superseded
\* approval, mismatch the owner scope, or reuse either method's identifier.
Reserve(r) ==
    /\ UNCHANGED <<policy, active, boot>>
    /\ IF active /\ r.policy = policy /\ r.scopeMatches /\ spent[policy] < Rounds
          /\ r.movement \notin Moves /\ r.physics \notin Checks
       THEN /\ pairs' = pairs \cup {r}
            /\ spent' = [spent EXCEPT ![policy] = @ + 1]
       ELSE UNCHANGED <<spent, pairs>>
Next == Revoke \/ Replace \/ Restart \/ (\E r \in Requests : Reserve(r))
Spec == Init /\ [][Next]_vars

TypeOK == /\ policy \in PolicyIds /\ active \in BOOLEAN /\ boot \in BOOLEAN
          /\ spent \in [PolicyIds -> 0..Rounds] /\ pairs \subseteq Requests
\* P-AWORK-01. Each method has its own namespace. A pair consumes one round.
Accounting ==
    /\ Cardinality(Moves) = Cardinality(pairs)
    /\ Cardinality(Checks) = Cardinality(pairs)
    /\ \A i \in PolicyIds : spent[i] = Cardinality({r \in pairs : r.policy = i})
Durable ==
    /\ (boot' # boot => UNCHANGED ledger)
    /\ pairs \subseteq pairs'
    /\ (pairs' # pairs =>
        /\ active /\ spent[policy] < Rounds
        /\ Cardinality(pairs' \ pairs) = 1
        /\ \A r \in pairs' \ pairs : r.policy = policy /\ r.scopeMatches)
Persistence == [][Durable]_vars
====================================================================
