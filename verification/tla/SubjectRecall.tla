------------------------ MODULE SubjectRecall ------------------------
EXTENDS Naturals, Sequences, FiniteSets
CONSTANTS Subject, Contents, Window
\* One query. A row carries subject tokens, literal content, owner and source eligibility.
Row == (SUBSET Subject) \X Contents \X BOOLEAN \X BOOLEAN
VARIABLES rows, answer
vars == <<rows, answer>>
Init == rows= <<>> /\ answer="unknown"
TypeOK == rows \in Seq(Row) /\ Len(rows)<=Window /\ answer \in Contents \cup {"unknown"}
Matches(r) == Subject \subseteq r[1] /\ r[3] /\ r[4]
Result(s) ==
    LET good == SelectSeq(s, Matches)
    IN IF Len(good)=0 THEN "unknown"
       ELSE IF \A i \in DOMAIN good : good[i][2]=Head(good)[2]
            THEN Head(good)[2] ELSE "unknown"
Observe(r) ==
    /\ rows'= <<r>> \o SubSeq(rows,1,IF Len(rows)=Window THEN Window-1 ELSE Len(rows))
    /\ answer'=Result(rows')
Next == \E r \in Row : Observe(r)
Spec == Init /\ [][Next]_vars
\* P-GROUND-23
Evidence == {c \in Contents : \E i \in DOMAIN rows :
    rows[i][3] /\ rows[i][4] /\ rows[i][1]=Subject /\ rows[i][2]=c}
LiteralOnly == IF Cardinality(Evidence)=1 THEN answer \in Evidence ELSE answer="unknown"
=======================================================================
