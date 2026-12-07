------------------------------ MODULE LawKeep ------------------------------
(* Laws that survive a Grid restart (P-LAWKEEP-01..04). Each id is a law with a version, or absent.
   `mem` is the law engine; `table` is the grid_laws table (a law, a removal mark, or no row);
   `pending` is the writes the store has not yet done (they are done one at a time, in order).
   A write may fail (it is then logged and dropped); `lost` holds the ids whose last change is therefore
   not stored. A restart keeps the table, loses the pending writes, and boots from the founding laws with the
   table read over them. A voted Polis constant (P-LAWKEEP-05) is the same shape: an id that is only ever
   set, kept by the same ordered writes, over its founding value. `hist` lists every state of the engine since the last boot. *)
EXTENDS Naturals, Sequences

CONSTANTS Ids, Versions, MaxChanges, MaxBoots, MaxFails

\* Numbers (TLC cannot compare a string with a number): versions are 0..2, these are not versions.
Unset == 101
Removed == 102
Absent == 100
Founding == 0     \* the version every founding law starts from

Changes == [kind : {"set"}, id : Ids, v : Versions] \cup [kind : {"remove"}, id : Ids]

VARIABLES mem, table, pending, hist, changes, boots, lost, fails
vars == <<mem, table, pending, hist, changes, boots, lost, fails>>

Boot(t) == [i \in Ids |->
    IF t[i] = Removed THEN Absent
    ELSE IF t[i] = Unset THEN Founding
    ELSE t[i]]

ApplyMem(m, c) == IF c.kind = "set" THEN [m EXCEPT ![c.id] = c.v] ELSE [m EXCEPT ![c.id] = Absent]
ApplyTable(t, c) == IF c.kind = "set" THEN [t EXCEPT ![c.id] = c.v] ELSE [t EXCEPT ![c.id] = Removed]

RECURSIVE ApplyAll(_, _)
ApplyAll(t, s) == IF s = <<>> THEN t ELSE ApplyAll(ApplyTable(t, Head(s)), Tail(s))

Init ==
    /\ table = [i \in Ids |-> Unset]
    /\ mem = Boot(table)
    /\ pending = <<>>
    /\ hist = <<mem>>
    /\ changes = 0
    /\ boots = 0
    /\ lost = {}
    /\ fails = 0

\* A change to the engine hands one write to the store.
Change(c) ==
    /\ changes < MaxChanges
    /\ mem' = ApplyMem(mem, c)
    /\ pending' = Append(pending, c)
    /\ hist' = Append(hist, mem')
    /\ changes' = changes + 1
    /\ lost' = lost \ {c.id}
    /\ UNCHANGED <<table, boots, fails>>

\* The store does the oldest write.
Write ==
    /\ pending # <<>>
    /\ table' = ApplyTable(table, Head(pending))
    /\ pending' = Tail(pending)
    /\ UNCHANGED <<mem, hist, changes, boots, lost, fails>>

\* P-LAWKEEP-04: the oldest write fails. Its law is not stored, unless a later write of it is queued.
Fail ==
    /\ pending # <<>>
    /\ fails < MaxFails
    /\ lost' = IF \E k \in 2..Len(pending) : pending[k].id = Head(pending).id
               THEN lost ELSE lost \cup {Head(pending).id}
    /\ pending' = Tail(pending)
    /\ fails' = fails + 1
    /\ UNCHANGED <<mem, table, hist, changes, boots>>

\* The Grid stops (writes not yet done are lost) and starts again.
Restart ==
    /\ boots < MaxBoots
    /\ mem' = Boot(table)
    /\ pending' = <<>>
    /\ hist' = <<mem'>>
    /\ boots' = boots + 1
    /\ lost' = {}
    /\ UNCHANGED <<table, changes, fails>>

Next == (\E c \in Changes : Change(c)) \/ Write \/ Fail \/ Restart
Spec == Init /\ [][Next]_vars

TypeOK ==
    /\ mem \in [Ids -> Versions \cup {Founding, Absent}]
    /\ table \in [Ids -> Versions \cup {Unset, Removed}]
    /\ pending \in Seq(Changes)
    /\ hist \in Seq([Ids -> Versions \cup {Founding, Absent}])

\* P-LAWKEEP-01, P-LAWKEEP-02: the engine is what the table gives once every pending write is done
\* (P-LAWKEEP-04: for every law none of whose last writes failed, so a later change repairs it).
Whole == \A i \in Ids \ lost : mem[i] = Boot(ApplyAll(table, pending))[i]

\* P-LAWKEEP-01: once the writes are done, a restart changes nothing.
Synced == pending = <<>> /\ lost = {} => Boot(table) = mem

\* A restart before the writes are done gives a state the engine really had since the last boot
\* (never a mixture, never a removed founding law brought back out of order).
Prefix == fails = 0 => \E k \in 1..Len(hist) : hist[k] = Boot(table)

\* P-LAWKEEP-03: a removed law is not in the engine, whatever the founding laws are.
RemovedStaysRemoved == \A i \in Ids : table[i] = Removed /\ pending = <<>> /\ i \notin lost => mem[i] = Absent
=============================================================================
