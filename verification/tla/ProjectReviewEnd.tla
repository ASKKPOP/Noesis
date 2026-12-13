------------------------- MODULE ProjectReviewEnd -------------------------
EXTENDS Naturals
CONSTANTS LastDay, Week, Workers
VARIABLES now, nextRun, endDate, scanned, ran
vars == <<now, nextRun, endDate, scanned, ran>>

Days == 1..LastDay
Within(day, end) == end = 0 \/ day <= end
FirstFuture(due, today) == due + Week * (1 + (today - due) \div Week)

\* Day 0 means an absent deadline or an unbounded end date.
Init == /\ now = 1 /\ nextRun = 1 /\ endDate \in 0..LastDay
        /\ scanned = [w \in Workers |-> 0] /\ ran = {}

Advance == /\ now < LastDay /\ now' = now + 1
           /\ UNCHANGED <<nextRun, endDate, scanned, ran>>

Scan(w) == /\ scanned' = [scanned EXCEPT ![w] = nextRun]
           /\ UNCHANGED <<now, nextRun, endDate, ran>>

Pause == /\ nextRun' = 0 /\ UNCHANGED <<now, endDate, scanned, ran>>

LegacyEnable == /\ endDate # 0
                /\ nextRun' = IF Within(now, endDate) THEN nextRun ELSE 0
                /\ endDate' = endDate
                /\ UNCHANGED <<now, scanned, ran>>

Run(w) ==
    /\ nextRun # 0 /\ nextRun <= now /\ scanned[w] = nextRun /\ Within(now, endDate)
    /\ LET future == FirstFuture(nextRun, now) IN
          nextRun' = IF Within(future, endDate) THEN future ELSE 0
    /\ ran' = ran \cup {<<nextRun, now>>}
    /\ UNCHANGED <<now, endDate, scanned>>

Next == Advance \/ Pause \/ LegacyEnable \/ \E w \in Workers : Scan(w) \/ Run(w)
Spec == Init /\ [][Next]_vars

TypeOK == /\ now \in Days /\ endDate \in 0..LastDay
          /\ nextRun \in 0..(LastDay + Week)
          /\ scanned \in [Workers -> 0..(LastDay + Week)]
          /\ ran \subseteq (Days \X Days)

\* P-GEND-01
EligibleReceipts == \A r \in ran : r[1] <= r[2] /\ Within(r[2], endDate)

\* P-GEND-02
UniqueReceipts == \A a,b \in ran : a[1] = b[1] => a = b
Advances == \A w \in Workers : Run(w) =>
    /\ <<nextRun, now>> \notin ran
    /\ IF endDate # 0 /\ FirstFuture(nextRun, now) > endDate
       THEN nextRun' = 0
       ELSE /\ nextRun' \in (now + 1)..(now + Week)
            /\ (nextRun' - nextRun) % Week = 0

\* P-GEND-03
LegacyCompatible ==
    /\ (LegacyEnable => /\ endDate' = endDate /\ nextRun' \in {0, nextRun})
    /\ (\A w \in Workers : endDate = 0 /\ Run(w) => nextRun' = FirstFuture(nextRun, now))
Transitions == [][Advances /\ LegacyCompatible]_vars
=============================================================================
