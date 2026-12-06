----------------------------- MODULE SocialCycle -----------------------------
(* The social cycle of a Brain on a Grid (port piece P4 PR 7b, 2026-12-05), both Brains.
   brain/src/noesis_brain/rpc/handler.py   _should_run_social_cycle, _run_social_cycle
   brain-rs/server/src/social.rs           social_due, social
   A cycle starts only when none runs. It reads what it may offer: the proposals still open for
   which no ballot is held, and the Groups not yet asked to be joined. The model then takes its
   time; at most one act comes of it. A vote saves the ballot first and queues the commit after. A
   proposal may close at any moment and never opens again; a held ballot on a closed proposal is
   revealed and forgotten. The Brain may restart at any moment: the ballot file stays, the Groups
   asked are forgotten.
   P-SOCIAL-05: one cycle at a time; a Group is asked to be joined once while the Brain runs.
   P-SOCIAL-06: a commit is queued only with its ballot saved, and no proposal gets a second one.
   The reveal itself (P-VOTE-05) is Vote.tla. The two slots exist so that a second cycle could
   show itself, were the start not guarded. *)
EXTENDS Integers, FiniteSets

CONSTANTS Props, Groups, Slots

None == "none"

VARIABLES held,      \* proposals with a ballot in the file
          closed, revealed,
          commits,   \* per proposal: commits queued, ever
          joins,     \* per Group: joins asked since this Brain started
          joined,    \* Groups asked since this Brain started
          state,     \* per slot: "idle", "asking", "saved"
          offP, offG, pick

vars == <<held, closed, revealed, commits, joins, joined, state, offP, offG, pick>>

Init == /\ held = {} /\ closed = {} /\ revealed = {} /\ joined = {}
        /\ commits = [p \in Props |-> 0] /\ joins = [g \in Groups |-> 0]
        /\ state = [s \in Slots |-> "idle"] /\ offP = [s \in Slots |-> {}]
        /\ offG = [s \in Slots |-> {}] /\ pick = [s \in Slots |-> None]

Free == \A s \in Slots : state[s] = "idle"

Starts(s) == /\ state[s] = "idle" /\ Free
             /\ state' = [state EXCEPT ![s] = "asking"]
             /\ offP' = [offP EXCEPT ![s] = Props \ (closed \cup held)]
             /\ offG' = [offG EXCEPT ![s] = Groups \ joined]
             /\ UNCHANGED <<held, closed, revealed, commits, joins, joined, pick>>

Done(s) == /\ state' = [state EXCEPT ![s] = "idle"] /\ offP' = [offP EXCEPT ![s] = {}]
           /\ offG' = [offG EXCEPT ![s] = {}] /\ pick' = [pick EXCEPT ![s] = None]

Saves(s, p) == /\ state[s] = "asking" /\ p \in offP[s]
               /\ held' = held \cup {p}
               /\ state' = [state EXCEPT ![s] = "saved"] /\ pick' = [pick EXCEPT ![s] = p]
               /\ UNCHANGED <<closed, revealed, commits, joins, joined, offP, offG>>

Queues(s) == /\ state[s] = "saved" /\ commits[pick[s]] < 2
             /\ commits' = [commits EXCEPT ![pick[s]] = @ + 1]
             /\ Done(s)
             /\ UNCHANGED <<held, closed, revealed, joins, joined>>

Joins(s, g) == /\ state[s] = "asking" /\ g \in offG[s] /\ joins[g] < 2
               /\ joined' = joined \cup {g}
               /\ joins' = [joins EXCEPT ![g] = @ + 1]
               /\ Done(s)
               /\ UNCHANGED <<held, closed, revealed, commits>>

\* No answer, "none", an act that is not offered, or a message or lore entry.
Other(s) == /\ state[s] = "asking" /\ Done(s)
            /\ UNCHANGED <<held, closed, revealed, commits, joins, joined>>

Closes(p) == /\ p \notin closed /\ closed' = closed \cup {p}
             /\ UNCHANGED <<held, revealed, commits, joins, joined, state, offP, offG, pick>>

Reveals(p) == /\ p \in held /\ p \in closed
              /\ held' = held \ {p} /\ revealed' = revealed \cup {p}
              /\ UNCHANGED <<closed, commits, joins, joined, state, offP, offG, pick>>

Restart == /\ joined' = {} /\ joins' = [g \in Groups |-> 0]
           /\ state' = [s \in Slots |-> "idle"] /\ offP' = [s \in Slots |-> {}]
           /\ offG' = [s \in Slots |-> {}] /\ pick' = [s \in Slots |-> None]
           /\ UNCHANGED <<held, closed, revealed, commits>>

Next == \/ \E s \in Slots : Starts(s) \/ Queues(s) \/ Other(s)
        \/ \E s \in Slots, p \in Props : Saves(s, p)
        \/ \E s \in Slots, g \in Groups : Joins(s, g)
        \/ \E p \in Props : Closes(p) \/ Reveals(p)
        \/ Restart

Spec == Init /\ [][Next]_vars /\ \A s \in Slots : WF_vars(Queues(s)) /\ WF_vars(Other(s))

TypeOK == /\ held \subseteq Props /\ closed \subseteq Props /\ revealed \subseteq Props
          /\ commits \in [Props -> 0..2] /\ joins \in [Groups -> 0..2] /\ joined \subseteq Groups
          /\ state \in [Slots -> {"idle", "asking", "saved"}]
OneAtATime == Cardinality({s \in Slots : state[s] # "idle"}) <= 1
OneJoin == \A g \in Groups : joins[g] <= 1
CommitWasSaved == \A p \in Props : commits[p] >= 1 => p \in held \cup revealed
OneCommit == \A p \in Props : commits[p] <= 1

CycleEnds == \A s \in Slots : (state[s] # "idle") ~> (state[s] = "idle")
=============================================================================
