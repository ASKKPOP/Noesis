--------------------- MODULE CommunityScopedReceipt ----------------------
EXTENDS Naturals, FiniteSets
CONSTANTS People, Groups, Days, Eligible
VARIABLES active, open, members, joins, day, written, lastRead, validRead, validWrite, validJoin
vars == <<active,open,members,joins,day,written,lastRead,validRead,validWrite,validJoin>>
Init == /\ active = Groups /\ open \in SUBSET Groups /\ members = {}
        /\ joins = {} /\ day = 0 /\ written = {} /\ lastRead = {}
        /\ validRead = TRUE /\ validWrite = TRUE /\ validJoin = TRUE
Join(p,g,exact,quotedDay) == /\ quotedDay = day /\ p \in Eligible /\ g \in active /\ g \in open /\ exact
    /\ <<p,g>> \notin members
    /\ ~(\E old \in Groups: <<p,day,old>> \in joins)
    /\ members' = members \cup {<<p,g>>} /\ joins' = joins \cup {<<p,day,g>>}
    /\ validJoin' = (validJoin /\ quotedDay = day /\ p \in Eligible /\ g \in active /\ g \in open /\ exact)
    /\ UNCHANGED <<active,open,day,written,lastRead,validRead,validWrite>>
Write(p,g) == /\ g \in active /\ <<p,g>> \in members
    /\ written' = written \cup {<<p,g>>}
    /\ validWrite' = (validWrite /\ g \in active /\ <<p,g>> \in members)
    /\ UNCHANGED <<active,open,members,joins,day,lastRead,validRead,validJoin>>
Read(p,g) == /\ g \in active /\ <<p,g>> \in members
    /\ lastRead' = {r \in written: r[2] = g}
    /\ validRead' = (validRead /\ g \in active /\ <<p,g>> \in members
        /\ (\A r \in lastRead': r[2] = g))
    /\ UNCHANGED <<active,open,members,joins,day,written,validWrite,validJoin>>
Close(g) == /\ active' = active \ {g}
    /\ UNCHANGED <<open,members,joins,day,written,lastRead,validRead,validWrite,validJoin>>
NextDay == /\ day + 1 \in Days /\ day' = day+1
    /\ UNCHANGED <<active,open,members,joins,written,lastRead,validRead,validWrite,validJoin>>
Next == NextDay \/ \E g \in Groups: (Close(g) \/ \E p \in People:
    (Write(p,g) \/ Read(p,g) \/ \E exact \in BOOLEAN, quotedDay \in Days: Join(p,g,exact,quotedDay)))
Spec == Init /\ [][Next]_vars
(* P-COMMFEED-01 *)
ScopedFeed == validRead /\ validWrite
(* P-COMMJOIN-01 *)
DailyJoin == validJoin /\ \A p \in People, d \in Days: Cardinality({g \in Groups: <<p,d,g>> \in joins}) <= 1
=============================================================================
