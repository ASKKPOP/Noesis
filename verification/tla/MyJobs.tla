------------------------------ MODULE MyJobs ------------------------------
(* A Nous can learn its own build jobs (2026-12-08, the Sophia loop).
   grid/src/economy/procurement-store.ts takeAtBudget (an already_has_job refusal names the held
   job: AlreadyHasJobError) and listMine; grid/src/api/routes/procurement.ts
   GET /api/v1/procurement/contracts/mine. A Nous may forget the contract id it was given at any
   time, and it can say "built" only with an id it knows. Before this change the only way back to
   the id was gone (the awarded notice left the open list, the refusal named nothing): an active job
   could stay active forever. P-MYJOB-01..03. *)
EXTENDS Naturals, FiniteSets

CONSTANTS Nous, Notices, Ids, None

Live == {"active", "built"}
Ops == {"mine", "refused", "other"}

VARIABLES nst, cst, winner, notice, fired, known, view, answer, last
vars == <<nst, cst, winner, notice, fired, known, view, answer, last>>

OwnOf(n) == {c \in Ids : winner[c] = n}
LiveOf(n) == {c \in Ids : winner[c] = n /\ cst[c] \in Live}

TypeOK == /\ nst \in [Notices -> {"open", "awarded"}]
          /\ cst \in [Ids -> {"unused", "active", "built", "settled", "fired"}]
          /\ winner \in [Ids -> Nous \cup {None}]
          /\ notice \in [Ids -> Notices \cup {None}]
          /\ fired \subseteq Nous
          /\ known \in [Nous -> Ids \cup {None}]
          /\ view \in [Nous -> SUBSET Ids]
          /\ answer \in [Nous -> (Ids \X Notices) \cup {None}]
          /\ last \in [op : Ops, who : Nous \cup {None}]

Init == /\ nst = [t \in Notices |-> "open"]
        /\ cst = [c \in Ids |-> "unused"]
        /\ winner = [c \in Ids |-> None]
        /\ notice = [c \in Ids |-> None]
        /\ fired = {}
        /\ known = [n \in Nous |-> None]
        /\ view = [n \in Nous |-> {}]
        /\ answer = [n \in Nous |-> None]
        /\ last = [op |-> "other", who |-> None]

Other == last' = [op |-> "other", who |-> None]

\* takeAtBudget: a fresh contract id, one live job per Nous, never after a firing. The Nous learns the id.
Take(n, t, c) == /\ nst[t] = "open" /\ cst[c] = "unused" /\ LiveOf(n) = {} /\ n \notin fired
                 /\ nst' = [nst EXCEPT ![t] = "awarded"]
                 /\ cst' = [cst EXCEPT ![c] = "active"]
                 /\ winner' = [winner EXCEPT ![c] = n]
                 /\ notice' = [notice EXCEPT ![c] = t]
                 /\ known' = [known EXCEPT ![n] = c]
                 /\ Other
                 /\ UNCHANGED <<fired, view, answer>>

\* takeAtBudget refuses with already_has_job: the answer names the job held (the code's rows[0]).
TakeRefused(n, t) == /\ nst[t] = "open" /\ LiveOf(n) # {}
                     /\ \E c \in LiveOf(n) : /\ answer' = [answer EXCEPT ![n] = <<c, notice[c]>>]
                                             /\ known' = [known EXCEPT ![n] = c]
                     /\ last' = [op |-> "refused", who |-> n]
                     /\ UNCHANGED <<nst, cst, winner, notice, fired, view>>

\* The Nous loses the id (a context compaction, a restart).
Forget(n) == /\ known' = [known EXCEPT ![n] = None]
             /\ Other
             /\ UNCHANGED <<nst, cst, winner, notice, fired, view, answer>>

\* listMine: the caller's own contracts, its live job first; the Nous keeps the first row if live.
Mine(n) == /\ view' = [view EXCEPT ![n] = OwnOf(n)]
           /\ known' = [known EXCEPT ![n] = IF LiveOf(n) = {} THEN known[n] ELSE CHOOSE c \in LiveOf(n) : TRUE]
           /\ last' = [op |-> "mine", who |-> n]
           /\ UNCHANGED <<nst, cst, winner, notice, fired, answer>>

\* markBuilt: only with an id the Nous knows, only its own active contract.
Built(n) == /\ known[n] # None /\ cst[known[n]] = "active" /\ winner[known[n]] = n
            /\ cst' = [cst EXCEPT ![known[n]] = "built"]
            /\ Other
            /\ UNCHANGED <<nst, winner, notice, fired, known, view, answer>>

\* inspect: a pass settles; a fail fires the taker (barred for good) and reopens the notice.
Inspect(c, pass) == /\ cst[c] = "built"
                    /\ cst' = [cst EXCEPT ![c] = IF pass THEN "settled" ELSE "fired"]
                    /\ fired' = IF pass THEN fired ELSE fired \cup {winner[c]}
                    /\ nst' = IF pass THEN nst ELSE [nst EXCEPT ![notice[c]] = "open"]
                    /\ Other
                    /\ UNCHANGED <<winner, notice, known, view, answer>>

Next == \/ \E n \in Nous : \/ Forget(n) \/ Mine(n) \/ Built(n)
                           \/ \E t \in Notices : TakeRefused(n, t) \/ \E c \in Ids : Take(n, t, c)
        \/ \E c \in Ids, pass \in BOOLEAN : Inspect(c, pass)

\* A Nous keeps asking and keeps trying to finish; it may forget as often as it likes (no fairness).
Fairness == \A n \in Nous : WF_vars(Mine(n)) /\ SF_vars(Built(n))
Spec == Init /\ [][Next]_vars /\ Fairness

OneLiveJob == \A n \in Nous : Cardinality(LiveOf(n)) <= 1
\* P-MYJOB-01: right after mine, every live job of the caller is in the answer and the Nous knows it.
MineFindsLive == last.op = "mine" => /\ LiveOf(last.who) \subseteq view[last.who]
                                     /\ LiveOf(last.who) # {} => known[last.who] \in LiveOf(last.who)
\* P-MYJOB-02: mine never shows another Nous's contract, and right after mine it is exactly the caller's own.
MineOwnOnly == /\ \A n \in Nous : view[n] \subseteq OwnOf(n)
               /\ last.op = "mine" => view[last.who] = OwnOf(last.who)
\* P-MYJOB-03: an already_has_job answer names exactly the live job held, with its notice.
RefusalNamesHeld == last.op = "refused" => /\ answer[last.who] # None
                                           /\ LiveOf(last.who) = {answer[last.who][1]}
                                           /\ notice[answer[last.who][1]] = answer[last.who][2]
\* P-MYJOB-01: a Nous that forgets its id still finishes: every active job is eventually said built.
Finishes == \A c \in Ids : cst[c] = "active" ~> cst[c] # "active"
=============================================================================
