------------------------------ MODULE LawKeep ------------------------------
(* Laws that survive a Grid restart (P-LAWKEEP-01..05). Each id has a law (a version) or none.
   `mem` is the law engine, `table` the grid_laws table, `disk` the founding laws in the config as
   written, `running` the founding laws this boot started from.
   A change is two steps: Save writes the row (it may fail: then nothing happens), Apply puts it in
   the engine. One change at a time. A vote closes only after its law is saved. A restart may come
   between any two steps.
   A voted Polis constant (P-LAWKEEP-06) is an id of this model that is only ever saved with a
   version, never repealed, and whose founding value is never edited. A boot applies a row only if the founding law it was made over is still
   the one in the config; otherwise it marks the row superseded. *)
EXTENDS Naturals

CONSTANTS Ids, Versions, MaxChanges, MaxBoots, MaxEdits, MaxFails, VoteId, VoteVersion

Absent == 100                         \* a number: TLC cannot compare a string with a number
Founding == {0, 3, Absent}            \* the founding law of an id: as shipped, edited, or none
Laws == Versions \cup Founding
NoRow == [state |-> "none", v |-> Absent, over |-> Absent]
Rows == [state : {"stands", "superseded"}, v : Laws, over : Founding] \cup {NoRow}
Idle == [busy |-> FALSE, id |-> VoteId, v |-> Absent]

VARIABLES mem, table, disk, running, inflight, vote, saved, stale, changes, boots, edits, fails
vars == <<mem, table, disk, running, inflight, vote, saved, stale, changes, boots, edits, fails>>

Stands(t, cfg, i) == t[i].state = "stands" /\ t[i].over = cfg[i]
Boot(t, cfg) == [i \in Ids |-> IF Stands(t, cfg, i) THEN t[i].v ELSE cfg[i]]
Marked(t, cfg) == [i \in Ids |->
    IF t[i].state = "stands" /\ t[i].over # cfg[i] THEN [t[i] EXCEPT !.state = "superseded"] ELSE t[i]]

Init ==
    /\ disk = [i \in Ids |-> 0]
    /\ running = disk
    /\ table = [i \in Ids |-> NoRow]
    /\ mem = running
    /\ inflight = Idle
    /\ vote = "open"
    /\ saved = {}
    /\ stale = {}
    /\ changes = 0 /\ boots = 0 /\ edits = 0 /\ fails = 0

\* v = Absent is a repeal.
Save(i, v) ==
    /\ ~inflight.busy
    /\ changes < MaxChanges
    /\ table' = [table EXCEPT ![i] = [state |-> "stands", v |-> v, over |-> running[i]]]
    /\ inflight' = [busy |-> TRUE, id |-> i, v |-> v]
    /\ saved' = saved \cup {<<i, v>>}
    /\ stale' = stale \ {i}
    /\ changes' = changes + 1
    /\ UNCHANGED <<mem, disk, running, vote, boots, edits, fails>>

\* The write fails: nothing changes (P-LAWKEEP-04).
Fail ==
    /\ ~inflight.busy
    /\ fails < MaxFails
    /\ fails' = fails + 1
    /\ UNCHANGED <<mem, table, disk, running, inflight, vote, saved, stale, changes, boots, edits>>

Apply ==
    /\ inflight.busy
    /\ mem' = [mem EXCEPT ![inflight.id] = inflight.v]
    /\ inflight' = Idle
    /\ UNCHANGED <<table, disk, running, vote, saved, stale, changes, boots, edits, fails>>

\* The tally closes the vote only once its law is saved and in the engine.
Tally ==
    /\ vote = "open"
    /\ ~inflight.busy
    /\ mem[VoteId] = VoteVersion
    /\ vote' = "tallied"
    /\ UNCHANGED <<mem, table, disk, running, inflight, saved, stale, changes, boots, edits, fails>>

Edit(i, f) ==
    /\ edits < MaxEdits
    /\ disk' = [disk EXCEPT ![i] = f]
    /\ edits' = edits + 1
    /\ UNCHANGED <<mem, table, running, inflight, vote, saved, stale, changes, boots, fails>>

Restart ==
    /\ boots < MaxBoots
    /\ running' = disk
    /\ mem' = Boot(table, disk)
    /\ table' = Marked(table, disk)
    /\ stale' = stale \cup {i \in Ids : table[i].state = "stands" /\ table[i].over # disk[i]}
    /\ inflight' = Idle
    /\ boots' = boots + 1
    /\ UNCHANGED <<disk, vote, saved, changes, edits, fails>>

Next ==
    \/ \E i \in Ids, v \in Versions \cup {Absent} : Save(i, v)
    \/ \E i \in Ids, f \in Founding : Edit(i, f)
    \/ Fail \/ Apply \/ Tally \/ Restart
Spec == Init /\ [][Next]_vars

TypeOK ==
    /\ mem \in [Ids -> Laws]
    /\ table \in [Ids -> Rows]
    /\ disk \in [Ids -> Founding] /\ running \in [Ids -> Founding]

\* P-LAWKEEP-01, P-LAWKEEP-02, P-LAWKEEP-03: between changes the engine is what a boot with the same
\* config would give: every change made, repeals included, and nothing else.
Synced == ~inflight.busy => mem = Boot(table, running)

\* P-LAWKEEP-04: a law in force that is not the founding one was saved.
OnlySavedInForce == \A i \in Ids : mem[i] # running[i] => <<i, mem[i]>> \in saved

\* P-LAWKEEP-04: a vote is closed only if its law was saved.
TalliedWasSaved == vote = "tallied" => <<VoteId, VoteVersion>> \in saved

\* P-LAWKEEP-05: once a boot found the founding law edited, the earlier change never comes back.
StaleNeverApplied == \A i \in stale : ~inflight.busy => mem[i] = running[i]
=============================================================================
