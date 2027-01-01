-------------------- MODULE ChatRecall --------------------
EXTENDS Naturals, Sequences, FiniteSets
CONSTANTS N, Extra, MaxHits, MaxChars
\* A turn ID names an immutable message. The last two on profile one are a diagnostic
\* and an empty turn. "live" is the set of remaining turns across both profiles.
Ids == 1..(N+Extra)
Transcript(p) == IF p = 1 THEN 1..N ELSE (N+1)..(N+Extra)
Eligible == 1..(N-2) \cup Transcript(2)
Size(i) == MaxChars + i - 3
Excerpt(i) == IF Size(i) > MaxChars THEN MaxChars ELSE Size(i)
VARIABLES profile, live, selected, preview, evidence
vars == <<profile, live, selected, preview, evidence>>
Init == /\ profile = 1 /\ live = Ids /\ selected = 0 /\ preview = {} /\ evidence = {}
Rows == live \cap Eligible \cap Transcript(profile)
\* A query is the set of IDs it matches. IDs increase chronologically.
Hits(q) == {i \in Rows \cap q :
    Cardinality({j \in Rows \cap q : j > i}) < MaxHits}
Neighbors(i) == {j \in Rows : ~\E k \in Rows :
    (i < k /\ k < j) \/ (j < k /\ k < i)}
Search(q) == /\ selected' \in Hits(q) \cup {0}
             /\ preview' = IF selected' = 0 THEN {} ELSE Neighbors(selected')
             /\ evidence' = {} /\ UNCHANGED <<profile, live>>
Delete(i) == /\ live' = live \ {i} /\ UNCHANGED <<profile, selected, preview>> /\ evidence' = {}
Send == /\ UNCHANGED <<profile, live, selected, preview>>
        /\ evidence' = IF selected \in Rows /\ Neighbors(selected) = preview THEN preview ELSE {}
SwitchProfile == /\ profile' = 3-profile /\ evidence' = {}
                 /\ UNCHANGED <<live, selected, preview>>
Next == SwitchProfile \/ (\E q \in {Ids, 1..3} : Search(q)) \/ (\E i \in live \cap Transcript(profile) : Delete(i)) \/ Send
Spec == Init /\ [][Next]_vars
TypeOK == /\ profile \in {1,2} /\ live \subseteq Ids /\ selected \in 0..(N+Extra) /\ preview \subseteq Ids /\ evidence \subseteq Ids
\* P-RECALL-01. Even a previously selected anchor must still be live at send.
LiveEvidence == /\ evidence \subseteq live \cap Eligible \cap Transcript(profile)
                /\ (evidence # {} => (selected \in evidence /\ evidence = preview /\ evidence = Neighbors(selected)))
                /\ Cardinality(evidence) <= 3
                /\ \A i \in evidence : Excerpt(i) <= MaxChars
                /\ \A q \in {Ids, 1..3} : Cardinality(Hits(q)) <= MaxHits
============================================================
