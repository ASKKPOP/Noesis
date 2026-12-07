----------------------------- MODULE GridTalk ------------------------------
(* The conversation cycle of a Rust Brain on a Grid (port piece P4 PR 4, 2026-12-05).
   brain-rs/server/src/conversation.rs   conversation_due, conversation_cycle
   grid/src/economy/conversation-store.ts awaitingNous: a thread is listed while its last
   word is the human's.
   A person writes at any moment. A tick starts a cycle only when none runs; the cycle reads the
   waiting threads, takes the first two, and for each the model answers, says nothing or fails,
   and the Grid takes the reply or refuses it.
   P-CONV-01: the model is asked only about a thread that was waiting when it was read.
   P-CONV-02: at most two replies a cycle; a reply is remembered exactly when the Grid took it.
   P-CONV-03: one cycle at a time, so a thread never gets two replies in a row.
   Not promised: a message written while the model works is covered by that reply's position
   in the thread and is not listed again (the Grid's rule, the same for the Python Brain). *)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS Humans, MaxSaid, PerCycle

VARIABLES last,       \* per human: "none", "human" or "nous", the thread's last word
          doubled,    \* some thread got a reply right after a reply
          said,       \* messages written
          busy,       \* a cycle runs
          queue,      \* the threads it has still to look at
          asking,     \* the thread the model is working on, or "none"
          listed,     \* what the read listed
          asked,      \* threads the model was asked about, this cycle
          replies,    \* replies posted and taken, this cycle
          taken,      \* replies the Grid took, ever
          remembered  \* exchanges remembered, ever

vars == <<last, doubled, said, busy, queue, asking, listed, asked, replies, taken, remembered>>

Init == /\ last = [h \in Humans |-> "none"] /\ doubled = FALSE /\ said = 0 /\ busy = FALSE
        /\ queue = <<>> /\ asking = "none" /\ listed = {} /\ asked = {} /\ replies = 0
        /\ taken = 0 /\ remembered = 0

Says(h) == /\ said < MaxSaid /\ said' = said + 1 /\ last' = [last EXCEPT ![h] = "human"]
           /\ UNCHANGED <<doubled, busy, queue, asking, listed, asked, replies, taken, remembered>>

\* The orders the Grid may list the waiting threads in.
Orders(S) == {s \in [1..Cardinality(S) -> S] : \A i, j \in 1..Cardinality(S) : i # j => s[i] # s[j]}

Waiting == {h \in Humans : last[h] = "human"}

\* A tick that finds no cycle running reads the inbox and keeps the first PerCycle threads.
Tick == /\ ~busy /\ busy' = TRUE /\ listed' = Waiting /\ asked' = {} /\ replies' = 0
        /\ \E o \in Orders(Waiting) :
             queue' = SubSeq(o, 1, IF Len(o) < PerCycle THEN Len(o) ELSE PerCycle)
        /\ UNCHANGED <<last, doubled, said, asking, taken, remembered>>

Ask == /\ busy /\ asking = "none" /\ queue # <<>>
       /\ asking' = Head(queue) /\ queue' = Tail(queue) /\ asked' = asked \cup {Head(queue)}
       /\ UNCHANGED <<last, doubled, said, busy, listed, replies, taken, remembered>>

Taken == /\ asking # "none"
         /\ doubled' = (doubled \/ last[asking] = "nous")
         /\ last' = [last EXCEPT ![asking] = "nous"]
         /\ replies' = replies + 1 /\ taken' = taken + 1 /\ remembered' = remembered + 1
         /\ asking' = "none"
         /\ UNCHANGED <<said, busy, queue, listed, asked>>

\* A blank answer, or a reply the Grid refuses: nothing is kept.
Nothing == /\ asking # "none" /\ asking' = "none"
           /\ UNCHANGED <<last, doubled, said, busy, queue, listed, asked, replies, taken, remembered>>

\* The model fails: the whole cycle ends.
Fails == /\ asking # "none" /\ asking' = "none" /\ queue' = <<>>
         /\ UNCHANGED <<last, doubled, said, busy, listed, asked, replies, taken, remembered>>

Ends == /\ busy /\ asking = "none" /\ queue = <<>> /\ busy' = FALSE
        /\ UNCHANGED <<last, doubled, said, queue, asking, listed, asked, replies, taken, remembered>>

Next == (\E h \in Humans : Says(h)) \/ Tick \/ Ask \/ Taken \/ Nothing \/ Fails \/ Ends

Spec == Init /\ [][Next]_vars /\ WF_vars(Ask) /\ WF_vars(Taken \/ Nothing \/ Fails) /\ WF_vars(Ends)

TypeOK == /\ last \in [Humans -> {"none", "human", "nous"}] /\ said \in 0..MaxSaid
          /\ busy \in BOOLEAN /\ asking \in Humans \cup {"none"}
AsksOnlyWhoWaited == asked \subseteq listed
AtMostPerCycle == replies <= PerCycle /\ Cardinality(asked) <= PerCycle
RemembersWhatWasTaken == remembered = taken
NeverTwiceInARow == ~doubled
NoMoreRepliesThanMessages == taken <= said

\* A started cycle ends, however the model and the Grid behave.
CycleEnds == busy ~> ~busy
=============================================================================
