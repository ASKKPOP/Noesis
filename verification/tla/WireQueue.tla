--------------------------- MODULE WireQueue ---------------------------
(* The offline action queue of a Brain on a Grid (port piece P4 PR 9), both Brains.
   brain/src/noesis_brain/wire/queue.py     WireQueue.enqueue, dequeue_batch, mark_acked
   brain/src/noesis_brain/wire/client.py    post_actions, _enqueue_all, _maybe_replay
   brain-rs/server/src/queue.rs
   A batch the Grid did not take (a transport error or a 5xx) is kept, one row per event, in a file that
   outlives the program. After a batch the Grid does take, the kept rows are sent again through the batch
   route, oldest first; rows the Grid answered 2xx for are deleted. A 4xx is not kept. The queue holds 
   at most Cap rows: when full the oldest goes first.
   P-WIREQ-01: a key the Grid took (the Brain was told so) is not sent again unless it is kept anew.
   P-WIREQ-02: a restart forgets nothing that was kept.
   P-WIREQ-03: the queue never holds more than Cap rows; the oldest goes first.
   P-WIREQ-04: only a transport error or a 5xx keeps a batch; a 4xx and a 2xx do not.
   P-WIREQ-05: nothing is sent that was not kept, in the order it was kept. EVENTS CAN BE LOST BY DESIGN:
               the cap evicts, and a batch the Grid took but whose answer was lost is sent again (the Grid
               answers a repeated key as a duplicate and does not dispatch it a second time). The checked
               invariant Accounted says only that a kept event is either still kept, acknowledged, or evicted. *)
EXTENDS Integers, Sequences, FiniteSets

CONSTANTS Keys, Cap, Batch, MaxOps

VARIABLES q,         \* the kept rows, oldest first (keys)
          pos,       \* per key: when it was last appended (0 = never)
          ops,       \* posts and replay steps so far
          online,    \* the last live post was taken: a replay may run
          acked,     \* keys the Brain was told the Grid took (and deleted)
          gridHas,   \* keys the Grid has recorded
          lost,      \* keys evicted at the cap
          kept,      \* keys ever kept
          maxEvict,  \* the largest `pos` of any evicted row
          wrongKeep  \* a batch was kept for a reply that is not a transport error or a 5xx

vars == <<q, pos, ops, online, acked, gridHas, lost, kept, maxEvict, wrongKeep>>
Range(s) == {s[i] : i \in 1..Len(s)}
Min(a, b) == IF a < b THEN a ELSE b
Max(a, b) == IF a > b THEN a ELSE b

Init == /\ q = <<>> /\ pos = [k \in Keys |-> 0] /\ ops = 0 /\ online = FALSE
        /\ acked = {} /\ gridHas = {} /\ lost = {} /\ kept = {} /\ maxEvict = 0 /\ wrongKeep = FALSE

\* `enqueue`: evict the oldest row if at the cap (even when the new row is then a duplicate), then add the key
\* unless it is already kept.
Keep(k, bad) ==
    LET full == Len(q) >= Cap
        q1   == IF full THEN Tail(q) ELSE q
    IN /\ q' = IF k \in Range(q1) THEN q1 ELSE Append(q1, k)
       /\ pos' = IF k \in Range(q1) THEN pos ELSE [pos EXCEPT ![k] = ops + 1]
       /\ lost' = IF full THEN lost \cup {Head(q)} ELSE lost
       /\ maxEvict' = IF full THEN Max(maxEvict, pos[Head(q)]) ELSE maxEvict
       /\ kept' = kept \cup {k}
       /\ acked' = acked \ {k}          \* a new event with this key is not the one that was acknowledged
       /\ wrongKeep' = (wrongKeep \/ bad)

\* A live post of event k. Taken (2xx): a replay may follow. 5xx or transport error: kept. 4xx: said, dropped.
Post(k, reply) ==
    /\ ops < MaxOps /\ ops' = ops + 1
    /\ CASE reply = "ok"     -> /\ online' = TRUE /\ gridHas' = gridHas \cup {k}
                                 /\ UNCHANGED <<q, pos, acked, lost, kept, maxEvict, wrongKeep>>
         [] reply = "client" -> /\ online' = FALSE /\ UNCHANGED <<q, pos, acked, gridHas, lost, kept, maxEvict, wrongKeep>>
         [] OTHER            -> /\ online' = FALSE /\ gridHas' = gridHas \cup {k} \* the Grid may have taken it
                                 /\ Keep(k, FALSE)

\* `_maybe_replay`: one batch of the oldest rows. The Grid takes it and the Brain hears so (rows deleted); or the
\* Grid takes it and the answer is lost (rows stay, the replay stops); or it does not take it (rows stay, the replay stops).
Replay(reply) ==
    /\ online /\ q # <<>> /\ ops < MaxOps /\ ops' = ops + 1
    /\ LET n == Min(Batch, Len(q))
           batch == Range(SubSeq(q, 1, n))
       IN CASE reply = "ok"   -> /\ q' = SubSeq(q, n + 1, Len(q)) /\ acked' = acked \cup batch
                                  /\ gridHas' = gridHas \cup batch /\ online' = TRUE
                               [] reply = "lost" -> /\ gridHas' = gridHas \cup batch /\ online' = FALSE /\ UNCHANGED <<q, acked>>
                               [] OTHER          -> /\ online' = FALSE /\ UNCHANGED <<q, acked, gridHas>>
    /\ UNCHANGED <<pos, lost, kept, maxEvict, wrongKeep>>

\* The program restarts: what was in memory is gone, the file is not.
Restart == /\ online' = FALSE /\ UNCHANGED <<q, pos, ops, acked, gridHas, lost, kept, maxEvict, wrongKeep>>

Next == \/ \E k \in Keys, r \in {"ok", "server", "down", "client"} : Post(k, r)
        \/ \E r \in {"ok", "lost", "fail"} : Replay(r)
        \/ Restart

Spec == Init /\ [][Next]_vars
\* Bounds: 3 keys, a cap of 2, batches of 2, at most 7 posts and replay steps, restarts at any time.

TypeOK == /\ Len(q) <= Cap /\ q \in Seq(Keys) /\ pos \in [Keys -> 0..MaxOps]
          /\ acked \subseteq Keys /\ gridHas \subseteq Keys /\ lost \subseteq Keys /\ kept \subseteq Keys
CapKept == Len(q) <= Cap
NoDuplicateRows == \A i, j \in 1..Len(q) : i # j => q[i] # q[j]
\* P-WIREQ-01: what the Brain was told the Grid took is not in the queue, so it is not sent again.
NoStaleSend == acked \cap Range(q) = {}
\* P-WIREQ-03/05: oldest first in the file, and what was evicted was older than everything still kept.
Fifo == \A i, j \in 1..Len(q) : i < j => pos[q[i]] < pos[q[j]]
EvictedOldest == \A k \in Range(q) : pos[k] > maxEvict
\* P-WIREQ-02: every kept event is still kept, acknowledged, or evicted: a restart (or anything else) forgets none.
Accounted == \A k \in kept : k \in Range(q) \/ k \in acked \/ k \in lost
\* P-WIREQ-04
OnlyFailuresKept == wrongKeep = FALSE
\* P-WIREQ-05: the batch route only ever carries kept rows (a row is sent from the queue and nowhere else).
SentWereKept == Range(q) \subseteq kept
=============================================================================
