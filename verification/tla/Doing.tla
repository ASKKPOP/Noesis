------------------------------ MODULE Doing ------------------------------
EXTENDS Integers, FiniteSets, Sequences
CONSTANTS Times, Requests, Groups, Outputs, Durations
VARIABLES spent, observed, phase, active, finished, latest, rate, signals, label, history
Ids == 1..Requests
Kinds == 1..Groups
Counts == [Kinds -> 0..Requests]
Samples == [tokens : Outputs \cup {-1}, ms : Durations]
\* Negative tokens represent missing or invalid usage. Keep exact fractions.
Average(s) == IF s.tokens < 0 \/ s.ms = 0 THEN <<>> ELSE <<1000*s.tokens, s.ms>>
\* 1 stopped, 2 stopping, 3 chat tool, 4 construction, 5 social,
\* 6 tool, 7 inference, 8 chat reply, 9 Grid, 10 idle, 11 unavailable.
Pick(s) == IF 1 \in s THEN 1 ELSE
    IF 2 \in s THEN 2 ELSE IF 3 \in s THEN 3 ELSE IF 4 \in s THEN 4
    ELSE IF 5 \in s THEN 5 ELSE IF 6 \in s THEN 6 ELSE IF 7 \in s THEN 7
    ELSE IF 8 \in s THEN 8 ELSE IF 9 \in s THEN 9 ELSE IF 10 \in s THEN 10 ELSE 11
Busy == \E k \in Kinds : active[k] > 0
Point(d,b) == IF d > 0 /\ d <= 3000 /\ b >= 0 /\ b <= d THEN <<100*b,d>> ELSE <<>>
\* P-DOING-04. Exhaust adjacent samples once, independently of the lifecycle.
ValidPoints == \A a,c \in Times, x,y \in Times :
    LET d == c-a
        b == y-x
        p == Point(d,b)
    IN IF c <= a \/ c > a+3000 \/ y < x \/ y > x+d THEN p = <<>>
       ELSE Len(p) = 2 /\ p[2] > 0 /\ p[1]*d = 100*b*p[2]
Init ==
    /\ spent = 0 /\ observed = 0
    /\ phase = [i \in Ids |-> 0]
    /\ active = [k \in Kinds |-> 0] /\ finished = active
    /\ latest = [tokens |-> -1, ms |-> 0] /\ rate = <<>>
    /\ signals = {} /\ label = 11 /\ history = FALSE
Start(i,k) ==
    /\ phase[i] = 0
    /\ phase' = [phase EXCEPT ![i] = k]
    /\ active' = [active EXCEPT ![k] = @ + 1]
    /\ UNCHANGED <<finished,latest,rate>>
Finish(i) ==
    LET k == phase[i] IN
    /\ k \in Kinds
    /\ phase' = [phase EXCEPT ![i] = k + Groups]
    /\ active' = [active EXCEPT ![k] = @ - 1]
    /\ finished' = [finished EXCEPT ![k] = @ + 1]
    /\ \/ UNCHANGED <<latest,rate>> \* Non-model finish. Failed inference reports missing usage.
       \/ /\ latest' \in Samples /\ rate' = Average(latest')
\* Check all UI snapshots independently of producer, including stale history.
Refresh ==
    /\ signals' \in SUBSET (1..10) /\ label' = Pick(signals')
    /\ history' \in BOOLEAN
Next ==
    \/ /\ signals = {} /\ ~history
       /\ UNCHANGED <<signals,label,history>>
       /\ \E i \in Ids : (\E k \in Kinds : Start(i,k)) \/ Finish(i)
       \* One unit of time before each lifecycle event.
       /\ spent' = spent + (IF Busy THEN 1 ELSE 0)
       /\ observed' = observed + (IF \E i \in Ids : phase[i] \in Kinds THEN 1 ELSE 0)
    \/ /\ signals = {} /\ ~history /\ \A i \in Ids : phase[i] = 0
       /\ UNCHANGED <<phase,active,finished,latest,rate,spent,observed>>
       /\ Refresh
    \/ /\ (signals # {} \/ history \/ (\A i \in Ids : phase[i] > Groups))
       /\ UNCHANGED <<phase,active,finished,latest,rate,spent,observed,signals,label,history>>
TypeOK ==
    /\ spent \in 0..(2*Requests) /\ observed \in 0..(2*Requests)
    /\ phase \in [Ids -> 0..(2*Groups)] /\ active \in Counts /\ finished \in Counts
    /\ latest \in Samples /\ rate \in {Average(s) : s \in Samples}
    /\ signals \subseteq 1..10 /\ label \in 1..11 /\ history \in BOOLEAN
\* P-DOING-01
ExactCounts == \A k \in Kinds :
    /\ active[k] = Cardinality({i \in Ids : phase[i] = k})
    /\ finished[k] = Cardinality({i \in Ids : phase[i] = k + Groups})
\* P-DOING-02
LatestRate == IF latest.tokens < 0 \/ latest.ms = 0 THEN rate = <<>>
              ELSE Len(rate) = 2 /\ rate[1] * latest.ms = latest.tokens * 1000 * rate[2] /\ rate[2] > 0
\* P-DOING-03
LivePriority == label \in signals \cup {11} /\ \A i \in signals : label <= i
\* P-DOING-04
BusyOnce == spent = observed
=============================================================================
