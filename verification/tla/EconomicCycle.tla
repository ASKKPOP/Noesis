--------------------------- MODULE EconomicCycle ---------------------------
(* The economic cycle of a Brain on a Grid (port piece P4 PR 8a), both Brains.
   brain/src/noesis_brain/rpc/handler.py   _should_run_economic_cycle, _run_economic_cycle
   brain-rs/server/src/economic.rs
   A cycle starts only when none runs. It reads the debts the Grid lists and offers those not
   left alone after a refusal. The model takes its time; at most one payment is sent. The Grid
   pays or refuses, and the answer may be lost (the Brain then takes it as refused). A notice
   open on the Grid and not yet bid on is offered too; a bid the Grid takes is remembered until
   the notice closes. Notices close at any time. A build job (a notice naming a parcel, Jobs) is
   taken, never bid on: the Grid refuses every bid on one, so it is never offered.
   P-ECON-01: a cycle starts only with a debt or a notice to offer.
   P-ECON-02: only a debt that was offered, and so listed, is paid.
   P-ECON-03: no notice is bid on twice while it stays open.
   P-ECON-04: one cycle at a time, so no debt has two payments on the way.
   P-ECON-05: a payment taken as refused is left alone for Wait ticks.
   P-ECON-06: a build job is never offered, so never chosen for a bid.
   A build job is taken instead (P-ECON-08). The cycle reads the Nous's own contracts, which may
   fail; only when they were read and show no live job (active or built) are the open build jobs
   not yet tried offered, at most JobsOffered of them. A take is tried once: taken, refused or
   its answer lost, it is not offered again while the notice stays open. The Grid gives a Nous
   one job at a time; the crew settles it (pass or fail) at any time. While the Nous holds an
   active job, every cycle first works on it (P-ECON-09): the work step may say the job is built.
   P-ECON-08: no take while a live job is held; no job tried twice while it stays open; at most
              JobsOffered offered at once.
   P-ECON-09: a cycle that started holding an active job has worked on it before it asks. *)
EXTENDS Integers, FiniteSets

CONSTANTS Debts, Notices, Jobs, Slots, Wait, MaxTick, JobsOffered
ASSUME Jobs \subseteq Notices

VARIABLES open,      \* debts the Grid still lists
          tick,
          refused,   \* per debt: tick of the payment taken as refused, or -1
          state,     \* per slot: "idle", "asking", "sending"
          offered, pick, started,
          early,     \* a payment was sent inside a wait
          notices,   \* notices the Grid lists as open
          bidOn,     \* notices bid on, while they stay open
          offeredN, pickN,
          rebid,     \* a notice was bid on while it was already bid on
          jobBid,    \* a build job was chosen for a bid
          job,       \* the Nous's live job on the Grid: NoJob, or <<notice, "active" | "built">>
          tried,     \* build jobs a take was sent for, while they stay open
          offeredJ, pickJ,
          need,      \* per slot: the cycle had something to put to the model
          activeAt,  \* per slot: it started holding an active job
          worked,    \* per slot: it has worked on that job
          sentJ,     \* ghost: build jobs a take was sent for, while they stay open
          badTake    \* a take was chosen while a live job was held, or for a job already tried

jobVars == <<job, tried, offeredJ, pickJ, need, activeAt, worked, sentJ, badTake>>
vars == <<open, tick, refused, state, offered, pick, started, early, notices, bidOn, offeredN, pickN, rebid, jobBid, jobVars>>
None == "none"
NoJob == <<>>

Init == /\ open = Debts /\ tick = 0 /\ refused = [d \in Debts |-> -1]
        /\ state = [s \in Slots |-> "idle"] /\ offered = [s \in Slots |-> {}]
        /\ pick = [s \in Slots |-> None] /\ started = [s \in Slots |-> 0] /\ early = FALSE
        /\ notices = Notices /\ bidOn = {} /\ offeredN = [s \in Slots |-> {}]
        /\ pickN = [s \in Slots |-> None] /\ rebid = FALSE /\ jobBid = FALSE
        /\ job = NoJob /\ tried = {} /\ offeredJ = [s \in Slots |-> {}] /\ pickJ = [s \in Slots |-> None]
        /\ need = [s \in Slots |-> FALSE] /\ activeAt = [s \in Slots |-> FALSE] /\ worked = [s \in Slots |-> FALSE]
        /\ sentJ = {} /\ badTake = FALSE

Free == \A s \in Slots : state[s] = "idle"
Waiting(d, t) == refused[d] >= 0 /\ t - refused[d] < Wait
Biddable == (notices \ bidOn) \ Jobs
Takeable == (notices \cap Jobs) \ tried
Min(a, b) == IF a < b THEN a ELSE b
Active == job # NoJob /\ job[2] = "active"

Idle(s) == /\ state' = [state EXCEPT ![s] = "idle"] /\ offered' = [offered EXCEPT ![s] = {}]
           /\ offeredN' = [offeredN EXCEPT ![s] = {}] /\ offeredJ' = [offeredJ EXCEPT ![s] = {}]
           /\ pick' = [pick EXCEPT ![s] = None] /\ pickN' = [pickN EXCEPT ![s] = None]
           /\ pickJ' = [pickJ EXCEPT ![s] = None]
           /\ started' = [started EXCEPT ![s] = 0]

\* The contracts were read (read) or not; only read with no live job are build jobs offered, the
\* first JobsOffered of those not tried.
Starts(s) == \E read \in BOOLEAN, J \in SUBSET Takeable :
             /\ state[s] = "idle" /\ Free
             /\ J = {} \/ (read /\ job = NoJob)
             /\ (read /\ job = NoJob) => Cardinality(J) = Min(JobsOffered, Cardinality(Takeable))
             /\ LET debts == {d \in open : ~Waiting(d, tick)}
                    decide == debts \cup Biddable \cup J # {}
                IN /\ decide \/ Active
                   /\ state' = [state EXCEPT ![s] = IF Active THEN "working" ELSE "asking"]
                   /\ need' = [need EXCEPT ![s] = decide]
                   /\ offered' = [offered EXCEPT ![s] = debts]
             /\ offeredN' = [offeredN EXCEPT ![s] = Biddable]
             /\ offeredJ' = [offeredJ EXCEPT ![s] = J]
             /\ activeAt' = [activeAt EXCEPT ![s] = Active]
             /\ worked' = [worked EXCEPT ![s] = FALSE]
             /\ started' = [started EXCEPT ![s] = tick]
             /\ refused' = [d \in Debts |-> IF Waiting(d, tick) /\ d \in open THEN refused[d] ELSE -1]
             /\ UNCHANGED <<open, tick, pick, early, notices, bidOn, pickN, rebid, jobBid, job, tried, pickJ, sentJ, badTake>>

\* The work step (P-ECON-09): a tool loop over the Grid's tools; it may say the job is built.
Works(s) == \E built \in BOOLEAN :
            /\ state[s] = "working"
            /\ job' = IF built /\ Active THEN <<job[1], "built">> ELSE job
            /\ worked' = [worked EXCEPT ![s] = TRUE]
            /\ IF need[s] THEN /\ state' = [state EXCEPT ![s] = "asking"]
                               /\ UNCHANGED <<offered, offeredN, offeredJ, pick, pickN, pickJ, started>>
                          ELSE Idle(s)
            /\ UNCHANGED <<open, tick, refused, early, notices, bidOn, rebid, jobBid, tried, need, activeAt, sentJ, badTake>>

KeepJobs == UNCHANGED <<job, tried, need, activeAt, worked, sentJ, badTake>>

Chooses(s, d) == /\ state[s] = "asking" /\ d \in offered[s]
                 /\ state' = [state EXCEPT ![s] = "sending"] /\ pick' = [pick EXCEPT ![s] = d]
                 /\ early' = (early \/ Waiting(d, started[s]))
                 /\ UNCHANGED <<open, tick, refused, offered, started, notices, bidOn, offeredN, pickN, rebid, jobBid, offeredJ, pickJ>> /\ KeepJobs

ChoosesN(s, n) == /\ state[s] = "asking" /\ n \in offeredN[s]
                  /\ state' = [state EXCEPT ![s] = "sending"] /\ pickN' = [pickN EXCEPT ![s] = n]
                  /\ rebid' = (rebid \/ n \in bidOn)
                  /\ jobBid' = (jobBid \/ n \in Jobs)
                  /\ UNCHANGED <<open, tick, refused, offered, pick, started, early, notices, bidOn, offeredN, offeredJ, pickJ>> /\ KeepJobs

ChoosesJ(s, j) == /\ state[s] = "asking" /\ j \in offeredJ[s]
                  /\ state' = [state EXCEPT ![s] = "sending"] /\ pickJ' = [pickJ EXCEPT ![s] = j]
                  /\ badTake' = (badTake \/ job # NoJob \/ j \in sentJ)
                  /\ UNCHANGED <<open, tick, refused, offered, pick, started, early, notices, bidOn, offeredN, pickN, rebid, jobBid,
                                 job, tried, offeredJ, need, activeAt, worked, sentJ>>

\* The Grid gives the job (the notice is open and the Nous holds none) or refuses, or the answer is
\* lost (it may have given it). Either way the job is tried.
TakeAnswered(s, given) ==
    /\ state[s] = "sending" /\ pickJ[s] # None
    /\ given => (pickJ[s] \in notices /\ job = NoJob)
    /\ job' = IF given THEN <<pickJ[s], "active">> ELSE job
    /\ notices' = IF given THEN notices \ {pickJ[s]} ELSE notices
    /\ tried' = IF given THEN tried \ {pickJ[s]} ELSE tried \cup {pickJ[s]}
    /\ Idle(s)
    /\ sentJ' = sentJ \cup {pickJ[s]}
    /\ UNCHANGED <<open, tick, refused, early, bidOn, rebid, jobBid, need, activeAt, worked, badTake>>

\* The crew passes or fails the job (or the Grid ends it): the Nous holds none.
Settles == /\ job # NoJob /\ job' = NoJob
           /\ UNCHANGED <<open, tick, refused, state, offered, pick, started, early, notices, bidOn, offeredN, pickN, rebid, jobBid,
                          tried, offeredJ, pickJ, need, activeAt, worked, sentJ, badTake>>

Declines(s) == /\ state[s] = "asking" /\ Idle(s)
               /\ UNCHANGED <<open, tick, refused, early, notices, bidOn, rebid, jobBid>> /\ KeepJobs

Paid(s) == /\ state[s] = "sending" /\ pick[s] # None /\ open' = open \ {pick[s]} /\ Idle(s)
           /\ UNCHANGED <<tick, refused, early, notices, bidOn, rebid, jobBid>> /\ KeepJobs

\* A bid the Grid takes (the notice is still open there) is remembered.
BidTaken(s) == /\ state[s] = "sending" /\ pickN[s] # None /\ pickN[s] \in notices /\ bidOn' = bidOn \cup {pickN[s]} /\ Idle(s)
               /\ UNCHANGED <<open, tick, refused, early, notices, rebid, jobBid>> /\ KeepJobs

BidRefused(s) == /\ state[s] = "sending" /\ pickN[s] # None /\ Idle(s)
                 /\ UNCHANGED <<open, tick, refused, early, notices, bidOn, rebid, jobBid>> /\ KeepJobs

\* A notice closes; what was tried on it is forgotten with it.
Closes(n) == /\ n \in notices /\ notices' = notices \ {n} /\ bidOn' = bidOn \ {n} /\ tried' = tried \ {n} /\ sentJ' = sentJ \ {n}
             /\ UNCHANGED <<open, tick, refused, state, offered, pick, started, early, offeredN, pickN, rebid, jobBid,
                            job, offeredJ, pickJ, need, activeAt, worked, badTake>>

\* Refused, or the answer was lost; in the second case the Grid may have paid.
Refused(s, paidAnyway) ==
    /\ state[s] = "sending" /\ pick[s] # None
    /\ refused' = [refused EXCEPT ![pick[s]] = started[s]]
    /\ open' = IF paidAnyway THEN open \ {pick[s]} ELSE open
    /\ Idle(s) /\ UNCHANGED <<tick, early, notices, bidOn, rebid, jobBid>> /\ KeepJobs

Ticks == /\ tick < MaxTick /\ tick' = tick + 1
         /\ UNCHANGED <<open, refused, state, offered, pick, started, early, notices, bidOn, offeredN, pickN, rebid, jobBid, jobVars>>

Next == \/ Ticks
        \/ \E s \in Slots : Starts(s) \/ Works(s) \/ Declines(s) \/ Paid(s) \/ BidTaken(s) \/ BidRefused(s)
        \/ \E s \in Slots, g \in BOOLEAN : TakeAnswered(s, g)
        \/ \E s \in Slots, j \in Jobs : ChoosesJ(s, j)
        \/ Settles
        \/ \E s \in Slots, d \in Debts : Chooses(s, d)
        \/ \E s \in Slots, n \in Notices : ChoosesN(s, n)
        \/ \E n \in Notices : Closes(n)
        \/ \E s \in Slots, b \in BOOLEAN : Refused(s, b)

Spec == Init /\ [][Next]_vars
        /\ \A s \in Slots : WF_vars(Works(s)) /\ WF_vars(Declines(s)) /\ WF_vars(Paid(s)) /\ WF_vars(BidTaken(s))
                           /\ WF_vars(BidRefused(s)) /\ WF_vars(\E g \in BOOLEAN : TakeAnswered(s, g))

TypeOK == /\ open \subseteq Debts /\ tick \in 0..MaxTick /\ refused \in [Debts -> -1..MaxTick]
          /\ state \in [Slots -> {"idle", "working", "asking", "sending"}]
          /\ job \in {NoJob} \cup (Jobs \X {"active", "built"}) /\ tried \subseteq Jobs
          /\ notices \subseteq Notices /\ bidOn \subseteq notices
OneAtATime == Cardinality({s \in Slots : state[s] # "idle"}) <= 1
OnePaymentOnTheWay == \A s, t \in Slots :
    (s # t /\ state[s] = "sending" /\ state[t] = "sending" /\ pick[s] # None) => pick[s] # pick[t]
OnlyListed == \A s \in Slots : (state[s] = "sending" /\ pick[s] # None) => pick[s] \in open
NoEarlyRetry == early = FALSE
NoRebid == rebid = FALSE
NoJobOffered == \A s \in Slots : offeredN[s] \cap Jobs = {}
NoBidOnJob == jobBid = FALSE
NoBadTake == badTake = FALSE
FewJobsOffered == \A s \in Slots : Cardinality(offeredJ[s]) <= JobsOffered /\ offeredJ[s] \subseteq Jobs
WorkedBeforeAsking == \A s \in Slots : (state[s] \in {"asking", "sending"} /\ activeAt[s]) => worked[s]

CycleEnds == \A s \in Slots : (state[s] # "idle") ~> (state[s] = "idle")
=============================================================================
