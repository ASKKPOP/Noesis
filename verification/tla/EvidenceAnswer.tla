------------------------ MODULE EvidenceAnswer -------------------------
EXTENDS Naturals
CONSTANT MaxReports
VARIABLES wins, losses, matches, textOnly, explicit, answer
vars == <<wins, losses, matches, textOnly, explicit, answer>>
\* One skill's current counts. The match count is saturated at two.
\* A delegated request can use a model or tools. A direct reply cannot.
Advice(w,l) == IF l = 0 THEN "success" ELSE IF w > 0 THEN "verify"
               ELSE IF l > 1 THEN "change" ELSE "check"
Delegate == [external |-> TRUE, total |-> 0, won |-> 0, lost |-> 0, advice |-> "none"]
Respond == IF explicit /\ textOnly /\ matches = 1 /\ wins + losses > 0
           THEN [external |-> FALSE, total |-> wins + losses, won |-> wins,
                 lost |-> losses, advice |-> Advice(wins,losses)]
           ELSE Delegate
Init == /\ wins = 0 /\ losses = 0 /\ matches = 0 /\ textOnly = FALSE /\ explicit = FALSE /\ answer = Delegate
Ask == /\ UNCHANGED <<wins,losses>> /\ matches' \in 0..2
       /\ textOnly' \in BOOLEAN /\ explicit' \in BOOLEAN /\ answer' = Respond'
Report(ok) == /\ wins + losses < MaxReports
              /\ wins' = IF ok THEN wins + 1 ELSE wins
              /\ losses' = IF ok THEN losses ELSE losses + 1
              /\ matches' = 0 /\ textOnly' = FALSE /\ explicit' = FALSE /\ answer' = Delegate
Revise == /\ wins' = 0 /\ losses' = 0 /\ matches' = 0 /\ textOnly' = FALSE /\ explicit' = FALSE /\ answer' = Delegate
Next == Ask \/ Report(TRUE) \/ Report(FALSE) \/ Revise
Spec == Init /\ [][Next]_vars
TypeOK == /\ wins \in 0..MaxReports /\ losses \in 0..MaxReports /\ wins + losses <= MaxReports
          /\ matches \in 0..2 /\ textOnly \in BOOLEAN /\ explicit \in BOOLEAN
          /\ answer.external \in BOOLEAN
          /\ answer.advice \in {"none","verify","change","check","success"}
\* P-EVANS-01
ExactAnswer ==
    /\ (answer.external <=> explicit = FALSE \/ textOnly = FALSE \/ matches # 1 \/ wins + losses = 0)
    /\ (~answer.external =>
        /\ answer.won = wins /\ answer.lost = losses /\ answer.total = wins + losses
        /\ (answer.advice = "verify" <=> wins > 0 /\ losses > 0)
        /\ (answer.advice = "change" <=> wins = 0 /\ losses >= 2)
        /\ (answer.advice = "check" <=> wins = 0 /\ losses = 1)
        /\ (answer.advice = "success" <=> losses = 0))
========================================================================
