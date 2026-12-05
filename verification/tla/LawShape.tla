------------------------------ MODULE LawShape ------------------------------
(* What a passed bill puts into the law engine (P-LAWSHAPE-01..03). Each step is one enactment by
   the tally: a bill that is a law (an id and a version), a broken law (it names an id too) or an act
   the Grid applies itself. appendLawTriggered adds to the engine, then records. *)
EXTENDS Naturals, Sequences

CONSTANTS Ids, Versions, MaxBills

Bills == [kind : {"law", "broken"}, id : Ids, v : Versions] \cup [kind : {"act"}]
None == [kind |-> "none"]

VARIABLES engine, passed, records
vars == <<engine, passed, records>>

Init == engine = [i \in Ids |-> None] /\ passed = <<>> /\ records = 0

Enact(b) ==
    /\ Len(passed) < MaxBills
    /\ passed' = Append(passed, b)
    /\ engine' = IF b.kind = "law" THEN [engine EXCEPT ![b.id] = b] ELSE engine
    /\ records' = records + 1

Next == \E b \in Bills : Enact(b)
Spec == Init /\ [][Next]_vars

TypeOK == engine \in [Ids -> Bills \cup {None}] /\ records \in 0..MaxBills

\* P-LAWSHAPE-01: only laws are ever in the engine.
OnlyLaws == \A i \in Ids : engine[i] # None => engine[i].kind = "law" /\ engine[i].id = i

\* P-LAWSHAPE-02: the engine holds, for each id, exactly the last law passed under it.
LawsAt(i) == {k \in 1..Len(passed) : passed[k].kind = "law" /\ passed[k].id = i}
LastKept == \A i \in Ids :
    IF LawsAt(i) = {} THEN engine[i] = None
    ELSE engine[i] = passed[CHOOSE k \in LawsAt(i) : \A j \in LawsAt(i) : j <= k]

\* P-LAWSHAPE-03: every enactment, law or not, is recorded once.
RecordedOnce == records = Len(passed)
=============================================================================
