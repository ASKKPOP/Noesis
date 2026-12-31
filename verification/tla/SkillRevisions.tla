-------------------- MODULE SkillRevisions --------------------
EXTENDS Naturals, Sequences
CONSTANTS MaxVersions, Contents
VARIABLES history, prior, expected, target, owned, action
vars == <<history, prior, expected, target, owned, action>>
Init == /\ history \in [1..1 -> Contents] /\ prior = history
        /\ expected = 0 /\ target = 0 /\ owned \in BOOLEAN /\ action = "outcome"
Step(kind, v, t, body) ==
    /\ action' = kind /\ expected' = v /\ target' = t
    /\ UNCHANGED owned /\ prior' = history
    /\ history' = IF owned /\ v = Len(history) /\ Len(history) < MaxVersions
                     /\ (kind = "revise" \/ (kind = "restore" /\ t \in 1..(Len(history)-1)))
                  THEN Append(history, IF kind = "restore" THEN history[t] ELSE body)
                  ELSE history
Revise(v) == \E b \in Contents : Step("revise", v, 0, b)
Restore(v) == \E t \in 0..MaxVersions : Step("restore", v, t, history[1])
ReportOutcome(v) == Step("outcome", v, 0, history[1])
Next == \E v \in 0..MaxVersions : Revise(v) \/ Restore(v) \/ ReportOutcome(v)
Spec == Init /\ [][Next]_vars
TypeOK == /\ history \in Seq(Contents) /\ prior \in Seq(Contents)
          /\ Len(history) \in 1..MaxVersions /\ owned \in BOOLEAN
          /\ {target, expected} \subseteq 0..MaxVersions
          /\ action \in {"revise", "restore", "outcome"}
\* P-SKREV-01. At the model bound no further append is simulated.
Preserved == LET old == Len(prior) IN
    /\ SubSeq(history, 1, old) = prior
    /\ IF ~owned \/ action = "outcome" \/ expected # old \/ old = MaxVersions
          \/ (action = "restore" /\ (target = 0 \/ target >= old))
       THEN history = prior
       ELSE /\ Len(history) = old + 1
            /\ (action = "restore" => history[old + 1] = prior[target])
===============================================================
