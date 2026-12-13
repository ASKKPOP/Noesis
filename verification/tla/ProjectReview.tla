------------------------- MODULE ProjectReview -------------------------
EXTENDS Naturals, FiniteSets
CONSTANTS GapHours, Revisions
VARIABLES start, gaps, simulation, rev, report

\* Sunday = 0. Weekends dominate the raw readings, and weekday maxima
\* repeat on consecutive days so both filtering and tie-breaking matter.
Weekend(i) == (start + i \div 24) % 7 \in {0,6}
Value(i) == IF Weekend(i) THEN 100 ELSE i % 24
Hours(w) == (168*w)..(168*w + 167)
Readings(w) == {i \in Hours(w) \ gaps : ~Weekend(i)}
FirstMax(s) == CHOOSE i \in s : \A j \in s :
                  Value(i) > Value(j) \/ (Value(i) = Value(j) /\ i <= j)

Init == /\ start \in 0..6 /\ gaps \in SUBSET GapHours
        /\ simulation \in BOOLEAN /\ rev \in Revisions /\ report = [ready |-> FALSE]

Review ==
    /\ report' = [ready |-> TRUE, isSimulation |-> simulation, revisionId |-> rev,
                  counts |-> [w \in 0..1 |-> Cardinality(Readings(w))],
                  peaks |-> [w \in 0..1 |-> IF Cardinality(Readings(w)) = 120
                                            THEN FirstMax(Readings(w)) ELSE 336]]
    /\ UNCHANGED <<start, gaps, simulation, rev>>
Next == Review
TypeOK == /\ start \in 0..6 /\ gaps \subseteq GapHours
          /\ simulation \in BOOLEAN /\ rev \in Revisions
          /\ report.ready \in BOOLEAN
          /\ (report.ready => /\ report.counts \in [0..1 -> 0..120]
                              /\ report.peaks \in [0..1 -> 0..336])

\* P-GREV-02. 336 represents null. For this signal the first weekday
\* maximum is always 23:00 on the first Monday through Friday present.
CompleteWeekdays ==
    report.ready =>
        /\ report.revisionId = rev /\ report.isSimulation = simulation
        /\ \A w \in 0..1 :
             LET missing == {i \in gaps \cap Hours(w) : ~Weekend(i)}
                 first == IF start = 0 THEN 1 ELSE IF start = 6 THEN 2 ELSE 0
             IN /\ report.counts[w] = 120 - Cardinality(missing)
                /\ report.peaks[w] = IF missing # {} THEN 336 ELSE w*168 + 24*first + 23
========================================================================
