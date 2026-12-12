-------------------------- MODULE NousWritingPlan --------------------------
EXTENDS Integers, Sequences
CONSTANT Size
VARIABLES artifacts, stale
vars == <<artifacts, stale>>
Init == /\ artifacts = <<>>
        /\ stale = 0
Observe == /\ stale' = Len(artifacts)
           /\ UNCHANGED artifacts
Commit(position) ==
    /\ position = Len(artifacts) + 1
    /\ position <= Size
    /\ artifacts' = Append(artifacts, position)
    /\ UNCHANGED stale
Next == Observe \/ Commit(stale + 1)
Spec == Init /\ [][Next]_vars
\* P-NAUTO-03
Prefix == /\ Len(artifacts) <= Size
          /\ \A i \in DOMAIN artifacts : artifacts[i] = i
============================================================================
