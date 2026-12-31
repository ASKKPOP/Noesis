------------------------ MODULE AdaptiveLessons ------------------------
EXTENDS Naturals, FiniteSets
CONSTANTS Groups, MaxHints
VARIABLES relevant, version, fresh, hints
vars == <<relevant, version, fresh, hints>>

\* A relevance bit stands for the phrase matcher. Rows 2 and 6 are versions
\* of one owned skill. Row 7 is foreign. Other rows are local tasks.
Success == <<0, 1, 0, 1, 0, 0, 1>>
Failure == <<1, 2, 2, 0, 1, 2, 1>>
Current(i, v) == i # 7 /\ (i # 2 \/ v = 1) /\ (i # 6 \/ v = 2)
Kind(i) == IF Success[i] > 0 THEN "verify"
           ELSE IF Failure[i] >= 2 THEN "change" ELSE "check"
Rank(i) == CASE Kind(i) = "verify" -> 1 [] Kind(i) = "change" -> 2 [] OTHER -> 3
Before(i, j) == Rank(i) < Rank(j) \/ (Rank(i) = Rank(j) /\ i < j)
Guidance(matches, v, valid) ==
    LET eligible == {i \in matches : valid /\ Current(i, v) /\ Failure[i] > 0}
        top == {i \in eligible : Cardinality({j \in eligible : Before(j, i)}) < MaxHints}
    IN [i \in top |-> Kind(i)]
Init == /\ relevant = {} /\ version = 1 /\ fresh = FALSE /\ hints = Guidance({}, 1, FALSE)
Plan(matches) == /\ relevant' = matches /\ UNCHANGED <<version, fresh>>
                  /\ hints' = Guidance(matches, version, fresh)
\* A committed write, including a new skill version, invalidates the cache.
Write(v) == /\ version' = v /\ UNCHANGED relevant /\ fresh' = FALSE
            /\ hints' = Guidance(relevant, v, FALSE)
Consolidate == /\ UNCHANGED <<relevant, version>> /\ fresh' = TRUE
               /\ hints' = Guidance(relevant, version, TRUE)
Next == Write(version) \/ Write(2) \/ Consolidate \/ (\E i \in Groups : Plan(relevant \cup {i}) \/ Plan(relevant \ {i}))
Spec == Init /\ [][Next]_vars
TypeOK == /\ fresh \in BOOLEAN /\ relevant \subseteq Groups /\ version \in {1, 2}
          /\ DOMAIN hints \subseteq Groups
          /\ hints \in [DOMAIN hints -> {"verify", "change", "check"}]
\* P-ADPLAN-01. The mixed row must outrank all repeats, even at the cap.
SafeHints ==
    LET available == IF ~fresh THEN {} ELSE relevant \ (IF version = 1 THEN {4, 6, 7} ELSE {2, 4, 7})
        shown == DOMAIN hints
    IN /\ shown \subseteq available
       /\ Cardinality(shown) = IF Cardinality(available) < MaxHints THEN Cardinality(available) ELSE MaxHints
       /\ (2 \in available => (2 \in shown /\ hints[2] = "verify"))
       /\ \A i \in shown \cap {3, 6} : hints[i] = "change"
       /\ \A i \in shown \cap {1, 5} : hints[i] = "check" /\ (available \cap {3, 6}) \subseteq shown
========================================================================
