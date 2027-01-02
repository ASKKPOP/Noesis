--------------------------- MODULE IntentPlan ---------------------------
EXTENDS Naturals, Sequences
CONSTANTS Actions, Qualifiers, Window
\* One goal. Wording is either the leading action or a recognized synonym.
Proposals == Actions \X Qualifiers \X BOOLEAN
Key(p) == <<p[1], p[2]>>
Same(a,b) == a[1] = b[1] /\ a[2] = b[2]
Items(s) == {s[i] : i \in DOMAIN s}
VARIABLES pending, history, valid
vars == <<pending, history, valid>>
Init == /\ pending = <<>> /\ history = <<>> /\ valid = TRUE
Add(s,p) == IF \E q \in Items(history) \cup Items(s) : Key(p) = Key(q)
            THEN s ELSE Append(s,p)
Plan(a,b) ==
    LET free == pending = <<>>
        batch == IF free THEN Add(Add(<<>>, a), b) ELSE <<>>
        fresh(p) == free /\ ~(\E q \in Items(history) : Same(p,q))
        wantA == IF fresh(a) THEN <<a>> ELSE <<>>
        wantB == IF fresh(b) /\ ~Same(a,b) THEN <<b>> ELSE <<>>
    IN /\ pending' = pending \o batch
       /\ valid' = (batch = wantA \o wantB)
       /\ UNCHANGED history
Finish ==
    /\ pending # <<>>
    /\ history' = <<Head(pending)>> \o
           (IF Len(history) = Window THEN SubSeq(history,1,Window-1) ELSE history)
    /\ pending' = Tail(pending)
    /\ UNCHANGED valid
Next == Finish \/ (\E a,b \in Proposals : Plan(a,b))
Spec == Init /\ [][Next]_vars
\* P-REPEAT-22
IntentSafe == valid /\ Len(history) <= Window /\ Len(pending) <= 2
=========================================================================
