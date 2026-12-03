------------------------------- MODULE Board -------------------------------
(* The team board of one Nous (2026-12-02, D-MIND-14). docs/superpowers/specs/2026-12-02-nous-helpers-board-design.md
   brain-rs/src/board.rs          Board::check / write (the rules), append-only entries
   brain-rs/server/src/board.rs   Team::call (the board tools), board.jsonl

   The lead and helpers act in any order. P-BOARD-01 write rights; P-BOARD-02 one owner per subtask, first
   come; P-BOARD-03 nothing lands twice, only finished work, only by its owner; P-BOARD-04 append-only;
   P-BOARD-05 a helper announces once. *)
EXTENDS Naturals, FiniteSets

CONSTANTS Helpers, MaxSubtasks, MaxEntries

Members == Helpers \cup {"lead"}
None == "none"

VARIABLES subs, owner, finished, landed, announced, takes, lands, assigners, entries, ann

vars == <<subs, owner, finished, landed, announced, takes, lands, assigners, entries, ann>>

Ids == 1..MaxSubtasks

Init == subs = {} /\ owner = [i \in Ids |-> None] /\ finished = {} /\ landed = {} /\ announced = {}
        /\ takes = [i \in Ids |-> 0] /\ lands = [i \in Ids |-> 0] /\ assigners = {} /\ entries = 0
        /\ ann = [h \in Helpers |-> 0]

Write == entries < MaxEntries /\ entries' = entries + 1
KeepAnn == UNCHANGED ann

AddSubtask(m) == Write /\ KeepAnn /\ Cardinality(subs) < MaxSubtasks /\ subs' = subs \cup {Cardinality(subs) + 1}
    /\ UNCHANGED <<owner, finished, landed, announced, takes, lands, assigners>>

Take(h, i) == Write /\ KeepAnn /\ i \in subs /\ owner[i] = None
    /\ owner' = [owner EXCEPT ![i] = h] /\ takes' = [takes EXCEPT ![i] = @ + 1]
    /\ UNCHANGED <<subs, finished, landed, announced, lands, assigners>>

Finish(h, i) == Write /\ KeepAnn /\ owner[i] = h /\ i \notin finished /\ finished' = finished \cup {i}
    /\ UNCHANGED <<subs, owner, landed, announced, takes, lands, assigners>>

Land(h, i) == Write /\ KeepAnn /\ owner[i] = h /\ i \in finished /\ i \notin landed
    /\ landed' = landed \cup {i} /\ lands' = [lands EXCEPT ![i] = @ + 1]
    /\ UNCHANGED <<subs, owner, finished, announced, takes, assigners>>

AnnounceLead == Write /\ KeepAnn /\ UNCHANGED <<subs, owner, finished, landed, announced, takes, lands, assigners>>

AnnounceHelper(h) == Write /\ h \notin announced /\ announced' = announced \cup {h}
    /\ ann' = [ann EXCEPT ![h] = @ + 1]
    /\ UNCHANGED <<subs, owner, finished, landed, takes, lands, assigners>>

\* Only the lead assigns; `assigners` records who ever wrote on Assign.
Assign(m) == Write /\ KeepAnn /\ m = "lead" /\ assigners' = assigners \cup {m}
    /\ UNCHANGED <<subs, owner, finished, landed, announced, takes, lands>>

Next == AnnounceLead
    \/ \E m \in Members : AddSubtask(m) \/ Assign(m)
    \/ \E h \in Helpers : AnnounceHelper(h) \/ \E i \in Ids : Take(h, i) \/ Finish(h, i) \/ Land(h, i)

Spec == Init /\ [][Next]_vars

TypeOK == subs \subseteq Ids /\ owner \in [Ids -> Helpers \cup {None}] /\ finished \subseteq subs /\ landed \subseteq finished

\* P-BOARD-01
OnlyLeadAssigns == assigners \subseteq {"lead"}
\* P-BOARD-02
OneOwner == \A i \in Ids : takes[i] <= 1 /\ (takes[i] = 1 <=> owner[i] # None)
\* P-BOARD-03
LandsOnce == \A i \in Ids : lands[i] <= 1 /\ (lands[i] = 1 => i \in finished)
\* P-BOARD-05: a helper announces at most once (the set can only grow by helpers not yet in it)
AnnounceOnce == \A h \in Helpers : ann[h] <= 1
\* P-BOARD-04: entries only grow; the count never exceeds the bound (append-only is the shape of every action)
AppendOnly == entries \in 0..MaxEntries
\* P-BOARD-04 over time: nothing is ever taken back — owners, finished and landed work, and the entry count
\* never shrink or change.
Grows == [][/\ entries' >= entries /\ finished \subseteq finished' /\ landed \subseteq landed'
            /\ \A i \in Ids : owner[i] # None => owner'[i] = owner[i]]_vars
=============================================================================
