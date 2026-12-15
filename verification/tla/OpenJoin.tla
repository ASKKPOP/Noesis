---- MODULE OpenJoin ----
EXTENDS Naturals, TLC
CONSTANT MaxFee
Charters == {"open", "approval", "dissolved"} \cup {ToString(i) : i \in 1..MaxFee}
VARIABLES charter, listed, result, checked
vars == <<charter, listed, result, checked>>
Init == charter \in Charters /\ listed = "none" /\ result = "none" /\ checked = "none"
Discover == listed' = charter /\ UNCHANGED <<charter, result, checked>>
Update == charter' \in Charters /\ UNCHANGED <<listed, result, checked>>
JoinOpen ==
    /\ listed = "open"
    /\ checked' = charter
    /\ result' = IF charter # "open" THEN "blocked"
                  ELSE CASE charter = "open" -> "joined"
                         [] charter = "approval" -> "pending"
                         [] charter = "dissolved" -> "blocked"
                         [] OTHER -> "charged"
    /\ UNCHANGED <<charter, listed>>
Next == Discover \/ Update \/ JoinOpen
Spec == Init /\ [][Next]_vars
TypeOK == checked \in Charters \cup {"none"} /\ charter \in Charters /\ listed \in Charters \cup {"none"}
          /\ result \in {"none","joined","pending","charged","blocked"}
\* P-PULSE-03
NoFeeOrPending == (result = "joined" <=> checked = "open") /\ result \notin {"pending","charged"}
====
