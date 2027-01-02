-------------------------- MODULE LiteralRecall --------------------------
EXTENDS Integers, Sequences
CONSTANTS Excerpts, Window
\* Newest first, for a fixed query. Zero represents an unknown answer.
Events == [own: BOOLEAN, draft: BOOLEAN, matches: BOOLEAN, excerpt: Excerpts]
Eligible(e) == e.own /\ ~e.draft /\ e.matches
VARIABLES history, reply
vars == <<history,reply>>
Init == history = <<>> /\ reply = -1
Insert(e) ==
    /\ history' = <<e>> \o (IF Len(history) = Window THEN SubSeq(history,1,Window-1) ELSE history)
    /\ reply' = -1
Lookup ==
    LET rows == SelectSeq(history, Eligible)
    IN /\ reply' = IF rows = <<>> THEN 0 ELSE Head(rows).excerpt
       /\ UNCHANGED history
Next == (\E e \in Events : Insert(e)) \/ Lookup
Spec == Init /\ [][Next]_vars
\* P-RECALL-22. Separate unknown from not yet asked using -1 for pending lookup.
Hits == {i \in DOMAIN history : history[i].own /\ ~history[i].draft /\ history[i].matches}
LiteralSafe == Len(history) <= Window /\
    (reply = -1 \/ (reply = 0 /\ Hits = {}) \/ (\E i \in Hits : reply = history[i].excerpt /\ (\A j \in Hits : i <= j)))
==========================================================================
