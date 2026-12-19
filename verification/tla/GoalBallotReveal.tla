----------------------------- MODULE GoalBallotReveal -----------------------------
EXTENDS Naturals
\* One proposal and Nous, two exact (choice, nonce) values, two concurrent cycles.
\* A cycle reserves a unique token before network await. A replacement may follow.
Ballots == {"first", "replacement"}
Held == Ballots \cup {"none"}
Cycles == 1..2
Tokens == 0..2
Phases == {"open", "reveal", "gone"}
Observations == Phases \cup {"failed", "unread"}
Stages == {"idle", "snapshot", "observed", "awaiting", "acknowledged", "done"}
NoSelection == [ballot |-> "none", current |-> "none", disk |-> "none", priorToken |-> 0]
NoCleanup == [attempted |-> FALSE, before |-> "none", expected |-> "none",
              response |-> FALSE, priorToken |-> 0, after |-> "none", afterToken |-> 0]

VARIABLES held, disk, memoryOnly, phase, stage, snapshot, observed, token, selection, cleanup
vars == <<held, disk, memoryOnly, phase, stage, snapshot, observed, token, selection, cleanup>>

Init == /\ held \in Held /\ disk = held /\ memoryOnly \in BOOLEAN /\ phase \in Phases
        /\ stage = [i \in Cycles |-> "idle"]
        /\ snapshot = [i \in Cycles |-> "none"]
        /\ observed = [i \in Cycles |-> "unread"]
        /\ token = 0 /\ selection = [i \in Cycles |-> NoSelection]
        /\ cleanup = [i \in Cycles |-> NoCleanup]

\* Saving a replacement may fail, leaving disk at the previous value.
Replace == /\ \E b \in Held, saved \in BOOLEAN :
                /\ held' = b /\ disk' = (IF saved THEN b ELSE disk)
           /\ UNCHANGED <<memoryOnly, phase, stage, snapshot, observed, token, selection, cleanup>>
Advance == /\ \E p \in Phases : phase' = p
           /\ UNCHANGED <<held, disk, memoryOnly, stage, snapshot, observed, token, selection, cleanup>>
Snapshot(i) == /\ stage[i] = "idle" /\ held # "none"
              /\ snapshot' = [snapshot EXCEPT ![i] = held]
              /\ stage' = [stage EXCEPT ![i] = "snapshot"]
              /\ UNCHANGED <<held, disk, memoryOnly, phase, observed, token, selection, cleanup>>
Observe(i) == /\ stage[i] = "snapshot"
             /\ \E answer \in {phase, "failed"} :
                   observed' = [observed EXCEPT ![i] = answer]
             /\ stage' = [stage EXCEPT ![i] = "observed"]
             /\ UNCHANGED <<held, disk, memoryOnly, phase, snapshot, token, selection, cleanup>>

\* The local reservation point, rather than a lock held across network await.
Eligible(i) == observed[i] = "reveal" /\ held = snapshot[i]
               /\ (memoryOnly \/ disk = snapshot[i]) /\ token = 0
Select(i) == /\ stage[i] = "observed" /\ Eligible(i)
            /\ stage' = [stage EXCEPT ![i] = "awaiting"]
            /\ token' = i
            /\ selection' = [selection EXCEPT ![i] = [ballot |-> snapshot[i],
                            current |-> held, disk |-> disk, priorToken |-> token]]
            /\ UNCHANGED <<held, disk, memoryOnly, phase, snapshot, observed, cleanup>>

\* A late completion cannot clear a successor's reservation or replacement ballot.
\* Persistence after deletion can fail. The safety property concerns in-memory exact identity.
Removal(i, response, absent) ==
 LET permitted == response /\ (IF absent THEN token = 0 ELSE token = i)
     after == IF permitted /\ held = snapshot[i] THEN "none" ELSE held
     afterToken == token IN
  /\ held' = after /\ token' = afterToken
  /\ disk' \in (IF after # held THEN {after, disk} ELSE {disk})
  /\ cleanup' = [cleanup EXCEPT ![i] = [attempted |-> TRUE, before |-> held,
        expected |-> snapshot[i], response |-> response, priorToken |-> token,
        after |-> after, afterToken |-> afterToken]]
  /\ stage' = [stage EXCEPT ![i] = (IF absent THEN "done" ELSE "acknowledged")]
  /\ UNCHANGED <<memoryOnly, phase, snapshot, observed, selection>>

Absent(i) == /\ stage[i] = "observed" /\ observed[i] = "gone"
             /\ Removal(i, TRUE, TRUE)
Acknowledge(i) == /\ stage[i] = "awaiting"
                  /\ \E accepted \in BOOLEAN : Removal(i, accepted, FALSE)
\* Model cancellation releasing a token and a possible late response after release.
Release(i) == /\ stage[i] \in {"awaiting", "acknowledged"} /\ token = i /\ token' = 0
              /\ stage' = [stage EXCEPT ![i] = (IF @ = "acknowledged" THEN "done" ELSE @)]
              /\ UNCHANGED <<held, disk, memoryOnly, phase, snapshot, observed, selection, cleanup>>
Skip(i) == /\ stage[i] = "observed" /\ observed[i] # "gone" /\ ~Eligible(i)
           /\ stage' = [stage EXCEPT ![i] = "done"]
           /\ UNCHANGED <<held, disk, memoryOnly, phase, snapshot, observed, token, selection, cleanup>>

Next == Replace \/ Advance \/ \E i \in Cycles :
           Snapshot(i) \/ Observe(i) \/ Select(i) \/ Absent(i) \/ Acknowledge(i) \/ Release(i) \/ Skip(i)
Spec == Init /\ [][Next]_vars
TypeOK == /\ held \in Held /\ disk \in Held /\ memoryOnly \in BOOLEAN /\ phase \in Phases
          /\ stage \in [Cycles -> Stages] /\ snapshot \in [Cycles -> Held]
          /\ observed \in [Cycles -> Observations] /\ token \in Tokens
          /\ selection \in [Cycles -> [ballot : Held, current : Held, disk : Held, priorToken : Tokens]]
          /\ cleanup \in [Cycles -> [attempted : BOOLEAN, before : Held, expected : Held,
                         response : BOOLEAN, priorToken : Tokens, after : Held, afterToken : Tokens]]
\* P-GOALREVEAL-01: the observation and exact held and durable identities at reservation.
\* No claim that Grid phase or ballot remains unchanged after that point.
SelectedFresh == \A i \in Cycles : selection[i].ballot # "none" =>
  /\ observed[i] = "reveal" /\ selection[i].ballot = snapshot[i]
  /\ selection[i].current = snapshot[i] /\ selection[i].priorToken = 0
  /\ (memoryOnly \/ selection[i].disk = snapshot[i])
\* P-GOALREVEAL-02: a failed/late response or stale absence does not erase a replacement.
CleanupSafe == \A i \in Cycles : cleanup[i].attempted =>
  LET c == cleanup[i]
      absent == observed[i] = "gone"
      allowed == c.response /\ (IF absent THEN c.priorToken = 0 ELSE c.priorToken = i)
      IN /\ ((c.before # c.expected \/ ~allowed) => c.after = c.before)
         /\ ((c.before = c.expected /\ allowed) => c.after = "none")
         /\ c.afterToken = c.priorToken
=============================================================================
