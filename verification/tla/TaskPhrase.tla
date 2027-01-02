-------------------------- MODULE TaskPhrase --------------------------
EXTENDS Naturals, Sequences
CONSTANTS Window, Qualifiers
\* For one goal, classify recognized phrases at the parser boundary.
Forms == {"find", "look for", "verify", "check that"}
Task == Forms \X Qualifiers \X BOOLEAN
Work(t) == t[1] \in {"find", "look for"}
Key(t) == <<Work(t),t[2]>>
Same(a,b) == /\ a[2] = b[2]
             /\ a[1]=b[1] \/ {a[1],b[1]}={"find","look for"}
                \/ {a[1],b[1]}={"verify","check that"}
VARIABLES pending, history, valid
vars == <<pending,history,valid>>
Init == pending= <<>> /\ history= <<>> /\ valid=TRUE
TypeOK == /\ pending \in Seq(Task) /\ history \in Seq(Task)
          /\ Len(pending)<=2 /\ Len(history)<=Window /\ valid \in BOOLEAN
Items(s) == {s[i] : i \in DOMAIN s}
Add(s,p) == IF \E q \in Items(history) \cup Items(s) : Key(p)=Key(q)
            THEN s ELSE Append(s,p)
Plan(a,b) ==
    LET free == pending= <<>>
        batch == IF free THEN Add(Add(<<>>,a),b) ELSE <<>>
        unseen(p) == free /\ ~(\E q \in Items(history) : Same(p,q))
        wantA == IF unseen(a) THEN <<a>> ELSE <<>>
        wantB == IF unseen(b) /\ ~Same(a,b) THEN <<b>> ELSE <<>>
    IN /\ pending'=pending \o batch
       /\ valid'=(batch=wantA \o wantB)
       /\ UNCHANGED history
Finish == /\ pending # <<>>
          /\ history'= <<Head(pending)>> \o SubSeq(history,1,IF Len(history)=Window THEN Window-1 ELSE Len(history))
          /\ pending'=Tail(pending)
          /\ UNCHANGED valid
Next == Finish \/ (\E a,b \in Task : Plan(a,b))
Spec == Init /\ [][Next]_vars
\* P-INTENT-23
FirstWording == valid
=======================================================================
