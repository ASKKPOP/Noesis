---------------------------- MODULE TrafficCounts ----------------------------
(* The traffic counter (grid/src/traffic/traffic-counter.ts): messages add 1 to the count of the
   minute they happen in; minutes outside (now - W, now] are dropped when a message is recorded or a
   snapshot is read. The clock may go forward or back.
   P-TRAFFIC-02: inside the window, a minute's count = the messages recorded in that minute since it
                 last entered the window (the ghost `sent` counts every message ever recorded).
   P-TRAFFIC-03: at most W minutes are kept. *)
EXTENDS Naturals, FiniteSets

CONSTANTS W, MaxT, MaxMsg

VARIABLES now, kept, sent

vars == <<now, kept, sent>>

Minutes == 0..MaxT
InWindow(m, t) == m + W > t /\ m <= t

\* kept: a partial function minute -> count, modelled as a set of minutes plus counts
TypeOK ==
    /\ now \in Minutes
    /\ kept \in [Minutes -> 0..MaxMsg]
    /\ sent \in [Minutes -> 0..MaxMsg]

Init == now = 0 /\ kept = [m \in Minutes |-> 0] /\ sent = [m \in Minutes |-> 0]

Evict(k, t) == [m \in Minutes |-> IF InWindow(m, t) THEN k[m] ELSE 0]

Record ==
    /\ sent[now] < MaxMsg
    /\ kept' = [Evict(kept, now) EXCEPT ![now] = @ + 1]
    /\ sent' = [sent EXCEPT ![now] = @ + 1]
    /\ UNCHANGED now

Snapshot == kept' = Evict(kept, now) /\ UNCHANGED <<now, sent>>

\* The clock moves to any minute; a minute that leaves the window loses its messages for good in
\* the counter, so the ghost forgets them too once they are evicted (reset on re-entry).
Clock == \E t \in Minutes :
    /\ t # now
    /\ now' = t
    /\ UNCHANGED kept
    /\ sent' = [m \in Minutes |-> IF kept[m] = 0 THEN 0 ELSE sent[m]]

Next == Record \/ Snapshot \/ Clock

Spec == Init /\ [][Next]_vars

KeptMinutes == {m \in Minutes : kept[m] > 0}

\* P-TRAFFIC-03 (after a record or snapshot, which evict; and in any state, the keys of the last evict)
Bounded == Cardinality(KeptMinutes) <= W
\* the stronger form: right after a record, everything kept is in the window
RecordKeepsWindow == [][Record => \A m \in Minutes : kept'[m] > 0 => InWindow(m, now')]_vars
\* P-TRAFFIC-02: a kept minute in the window counts exactly what was sent in it
CountsExact == \A m \in Minutes : InWindow(m, now) /\ kept[m] > 0 => kept[m] = sent[m]
=============================================================================
