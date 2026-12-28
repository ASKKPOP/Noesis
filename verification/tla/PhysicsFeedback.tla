-------------------- MODULE PhysicsFeedback --------------------
EXTENDS Naturals, Sequences
CONSTANT Limit
VARIABLES ledger, latest, boot, response, feedback
vars == <<ledger, latest, boot, response, feedback>>
Kinds == {"matchingFailure", "success", "manual", "otherScope"}
Eligible == {i \in DOMAIN ledger : ledger[i] = "matchingFailure"}
Newest == IF Eligible = {} THEN 0
          ELSE CHOOSE i \in Eligible : \A j \in Eligible : j <= i
Init == /\ ledger = <<>> /\ latest = 0 /\ boot = FALSE
        /\ response = 0 /\ feedback = 0
Record(kind) ==
    /\ Len(ledger) < Limit
    /\ ledger' = Append(ledger, kind)
    /\ latest' = IF kind = "matchingFailure" THEN Len(ledger') ELSE latest
    /\ response' = 0 /\ feedback' = 0 /\ UNCHANGED boot
Restart == /\ boot' = ~boot /\ UNCHANGED <<ledger, latest>>
           /\ response' = 0 /\ feedback' = 0
\* Index zero means no valid response. A different index is a stale or
\* mismatched receipt. Only an exact match allows the design input.
ReadGrid(i) ==
    /\ UNCHANGED <<ledger, latest, boot>>
    /\ response' = i
    /\ feedback' = IF latest # 0 /\ i = latest THEN latest ELSE 0
Next == Restart \/ (\E k \in Kinds : Record(k)) \/ (\E i \in 0..Len(ledger) : ReadGrid(i))
Spec == Init /\ [][Next]_vars
TypeOK == /\ ledger \in Seq(Kinds) /\ Len(ledger) <= Limit /\ boot \in BOOLEAN
          /\ {latest, response, feedback} \subseteq 0..Len(ledger)
\* P-PHYSLEARN-01
ExactFeedback == /\ latest = Newest
                 /\ feedback = (IF response = Newest THEN Newest ELSE 0)
Persistence == [][boot' # boot => UNCHANGED <<ledger, latest>>]_vars
====================================================================
