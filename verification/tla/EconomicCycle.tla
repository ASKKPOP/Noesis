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
   P-ECON-06: a build job is never offered, so never chosen for a bid. *)
EXTENDS Integers, FiniteSets

CONSTANTS Debts, Notices, Jobs, Slots, Wait, MaxTick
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
          jobBid     \* a build job was chosen for a bid

vars == <<open, tick, refused, state, offered, pick, started, early, notices, bidOn, offeredN, pickN, rebid, jobBid>>
None == "none"

Init == /\ open = Debts /\ tick = 0 /\ refused = [d \in Debts |-> -1]
        /\ state = [s \in Slots |-> "idle"] /\ offered = [s \in Slots |-> {}]
        /\ pick = [s \in Slots |-> None] /\ started = [s \in Slots |-> 0] /\ early = FALSE
        /\ notices = Notices /\ bidOn = {} /\ offeredN = [s \in Slots |-> {}]
        /\ pickN = [s \in Slots |-> None] /\ rebid = FALSE /\ jobBid = FALSE

Free == \A s \in Slots : state[s] = "idle"
Waiting(d, t) == refused[d] >= 0 /\ t - refused[d] < Wait
Biddable == (notices \ bidOn) \ Jobs

Starts(s) == /\ state[s] = "idle" /\ Free
             /\ {d \in open : ~Waiting(d, tick)} \cup Biddable # {}
             /\ state' = [state EXCEPT ![s] = "asking"]
             /\ offered' = [offered EXCEPT ![s] = {d \in open : ~Waiting(d, tick)}]
             /\ offeredN' = [offeredN EXCEPT ![s] = Biddable]
             /\ started' = [started EXCEPT ![s] = tick]
             /\ refused' = [d \in Debts |-> IF Waiting(d, tick) /\ d \in open THEN refused[d] ELSE -1]
             /\ UNCHANGED <<open, tick, pick, early, notices, bidOn, pickN, rebid, jobBid>>

Idle(s) == /\ state' = [state EXCEPT ![s] = "idle"] /\ offered' = [offered EXCEPT ![s] = {}]
           /\ offeredN' = [offeredN EXCEPT ![s] = {}]
           /\ pick' = [pick EXCEPT ![s] = None] /\ pickN' = [pickN EXCEPT ![s] = None]
           /\ started' = [started EXCEPT ![s] = 0]

Chooses(s, d) == /\ state[s] = "asking" /\ d \in offered[s]
                 /\ state' = [state EXCEPT ![s] = "sending"] /\ pick' = [pick EXCEPT ![s] = d]
                 /\ early' = (early \/ Waiting(d, started[s]))
                 /\ UNCHANGED <<open, tick, refused, offered, started, notices, bidOn, offeredN, pickN, rebid, jobBid>>

ChoosesN(s, n) == /\ state[s] = "asking" /\ n \in offeredN[s]
                  /\ state' = [state EXCEPT ![s] = "sending"] /\ pickN' = [pickN EXCEPT ![s] = n]
                  /\ rebid' = (rebid \/ n \in bidOn)
                  /\ jobBid' = (jobBid \/ n \in Jobs)
                  /\ UNCHANGED <<open, tick, refused, offered, pick, started, early, notices, bidOn, offeredN>>

Declines(s) == /\ state[s] = "asking" /\ Idle(s)
               /\ UNCHANGED <<open, tick, refused, early, notices, bidOn, rebid, jobBid>>

Paid(s) == /\ state[s] = "sending" /\ pick[s] # None /\ open' = open \ {pick[s]} /\ Idle(s)
           /\ UNCHANGED <<tick, refused, early, notices, bidOn, rebid, jobBid>>

\* A bid the Grid takes (the notice is still open there) is remembered.
BidTaken(s) == /\ state[s] = "sending" /\ pickN[s] # None /\ pickN[s] \in notices /\ bidOn' = bidOn \cup {pickN[s]} /\ Idle(s)
               /\ UNCHANGED <<open, tick, refused, early, notices, rebid, jobBid>>

BidRefused(s) == /\ state[s] = "sending" /\ pickN[s] # None /\ Idle(s)
                 /\ UNCHANGED <<open, tick, refused, early, notices, bidOn, rebid, jobBid>>

Closes(n) == /\ n \in notices /\ notices' = notices \ {n} /\ bidOn' = bidOn \ {n}
             /\ UNCHANGED <<open, tick, refused, state, offered, pick, started, early, offeredN, pickN, rebid, jobBid>>

\* Refused, or the answer was lost; in the second case the Grid may have paid.
Refused(s, paidAnyway) ==
    /\ state[s] = "sending" /\ pick[s] # None
    /\ refused' = [refused EXCEPT ![pick[s]] = started[s]]
    /\ open' = IF paidAnyway THEN open \ {pick[s]} ELSE open
    /\ Idle(s) /\ UNCHANGED <<tick, early, notices, bidOn, rebid, jobBid>>

Ticks == /\ tick < MaxTick /\ tick' = tick + 1
         /\ UNCHANGED <<open, refused, state, offered, pick, started, early, notices, bidOn, offeredN, pickN, rebid, jobBid>>

Next == \/ Ticks
        \/ \E s \in Slots : Starts(s) \/ Declines(s) \/ Paid(s) \/ BidTaken(s) \/ BidRefused(s)
        \/ \E s \in Slots, d \in Debts : Chooses(s, d)
        \/ \E s \in Slots, n \in Notices : ChoosesN(s, n)
        \/ \E n \in Notices : Closes(n)
        \/ \E s \in Slots, b \in BOOLEAN : Refused(s, b)

Spec == Init /\ [][Next]_vars
        /\ \A s \in Slots : WF_vars(Declines(s)) /\ WF_vars(Paid(s)) /\ WF_vars(BidTaken(s)) /\ WF_vars(BidRefused(s))

TypeOK == /\ open \subseteq Debts /\ tick \in 0..MaxTick /\ refused \in [Debts -> -1..MaxTick]
          /\ state \in [Slots -> {"idle", "asking", "sending"}]
          /\ notices \subseteq Notices /\ bidOn \subseteq notices
OneAtATime == Cardinality({s \in Slots : state[s] # "idle"}) <= 1
OnePaymentOnTheWay == \A s, t \in Slots :
    (s # t /\ state[s] = "sending" /\ state[t] = "sending" /\ pick[s] # None) => pick[s] # pick[t]
OnlyListed == \A s \in Slots : (state[s] = "sending" /\ pick[s] # None) => pick[s] \in open
NoEarlyRetry == early = FALSE
NoRebid == rebid = FALSE
NoJobOffered == \A s \in Slots : offeredN[s] \cap Jobs = {}
NoBidOnJob == jobBid = FALSE

CycleEnds == \A s \in Slots : (state[s] # "idle") ~> (state[s] = "idle")
=============================================================================
