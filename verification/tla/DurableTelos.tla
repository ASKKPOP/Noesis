----------------------------- MODULE DurableTelos -----------------------------
EXTENDS Naturals, Sequences, FiniteSets
CONSTANT MaxGoals, MaxRevision
VARIABLES goals, revision, observed, dismissed, initialized, matchCount, binding, receiptRevision, requestCount
vars == <<goals, revision, observed, dismissed, initialized, matchCount, binding, receiptRevision, requestCount>>
Init == /\ goals = <<>> /\ revision = 0 /\ observed = 0
        /\ dismissed = {} /\ initialized = FALSE /\ matchCount \in 0..2 /\ binding = 0 /\ receiptRevision = 0 /\ requestCount = 0
Import == /\ ~initialized /\ initialized' = TRUE
          /\ goals' = <<1>> /\ UNCHANGED <<revision, observed, dismissed, matchCount, binding, receiptRevision, requestCount>>
Read == /\ observed' = revision /\ UNCHANGED <<goals, revision, dismissed, initialized, matchCount, binding, receiptRevision, requestCount>>
Add == /\ initialized /\ observed = revision /\ Len(goals) < MaxGoals /\ revision < MaxRevision
       /\ goals' = Append(goals, Len(goals)+1) /\ revision' = revision+1
       /\ UNCHANGED <<observed, dismissed, initialized, matchCount, binding, receiptRevision, requestCount>>
Dismiss == /\ initialized /\ observed = revision /\ revision < MaxRevision
           /\ \E g \in 1..Len(goals): /\ g \notin dismissed /\ dismissed' = dismissed \cup {g}
           /\ revision' = revision+1 /\ UNCHANGED <<goals, observed, initialized, matchCount, binding, receiptRevision, requestCount>>
Edit == /\ initialized /\ observed = revision /\ revision < MaxRevision
        /\ revision' = revision+1 /\ UNCHANGED <<goals, observed, dismissed, initialized, matchCount, binding, receiptRevision, requestCount>>
(* P-DURTELOS-03: binding requires exactly one match; zero means quarantined. *)
Bind == /\ initialized /\ binding = 0 /\ matchCount = 1 /\ binding' = 1
        /\ UNCHANGED <<goals, revision, observed, dismissed, initialized, matchCount, receiptRevision, requestCount>>
(* P-DURTELOS-04: a fresh request binds one receipt atomically, replay is read-only. *)
Request == /\ initialized /\ observed = revision /\ requestCount = 0 /\ revision < MaxRevision
           /\ revision' = revision+1 /\ receiptRevision' = revision' /\ requestCount'=1
           /\ UNCHANGED <<goals, observed, dismissed, initialized, matchCount, binding>>
Replay == /\ requestCount = 1 /\ UNCHANGED vars
Restart == /\ initialized /\ UNCHANGED vars
Next == Import \/ Read \/ Add \/ Dismiss \/ Edit \/ Bind \/ Request \/ Replay \/ Restart
Spec == Init /\ [][Next]_vars
TypeOK == /\ goals \in Seq(1..MaxGoals) /\ revision \in 0..MaxRevision
          /\ observed \in 0..MaxRevision /\ dismissed \subseteq 1..MaxGoals /\ initialized \in BOOLEAN /\ matchCount \in 0..2 /\ binding \in 0..1 /\ receiptRevision \in 0..MaxRevision /\ requestCount \in 0..2
(* P-DURTELOS-01 and P-DURTELOS-02: stable sequence and retained dismissals. *)
Ordered == \A i \in 1..Len(goals): goals[i] = i
Retained == dismissed \subseteq 1..Len(goals)
CurrentView == observed <= revision
NoAmbiguousBinding == binding # 0 => matchCount = 1
OneReceipt == /\ requestCount <= 1 /\ receiptRevision <= revision
=============================================================================
