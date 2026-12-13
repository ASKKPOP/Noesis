------------------------- MODULE NousEiaDispatch -------------------------
EXTENDS Naturals, FiniteSets
CONSTANTS Boards, MaxBatch, MaxEpoch, MaxPoll
VARIABLES policy, epoch, poll, lastPoll, phase, batch, seen, eligible, request, dispatched
vars == <<policy, epoch, poll, lastPoll, phase, batch, seen, eligible, request, dispatched>>
off == "off"
on == "automatic"
noRequest == [url |-> "", input |-> <<>>]
publicRequest == [url |-> "https://noesiis.com/api/energy/eia", input |-> <<>>]

Init ==
    /\ policy = on /\ epoch = 0 /\ poll = 1 /\ lastPoll = 0
    /\ phase = "idle" /\ batch = {} /\ seen = 0
    /\ eligible = {} /\ request = noRequest /\ dispatched = {}

Toggle ==
    /\ epoch < MaxEpoch
    /\ policy' = IF policy = on THEN off ELSE on
    /\ epoch' = epoch + 1
    /\ UNCHANGED <<poll, lastPoll, phase, batch, seen, eligible, request, dispatched>>

PollClock ==
    /\ poll < MaxPoll /\ poll' = poll + 1
    /\ UNCHANGED <<policy, epoch, lastPoll, phase, batch, seen, eligible, request, dispatched>>

Refresh(es) ==
    /\ eligible' = es
    /\ UNCHANGED <<policy, epoch, poll, lastPoll, phase, batch, seen, request, dispatched>>

ListDue(bs) ==
    /\ phase = "idle" /\ policy = on /\ poll > lastPoll
    /\ bs \subseteq eligible /\ Cardinality(bs) \in 1..MaxBatch
    /\ phase' = "listed" /\ lastPoll' = poll /\ batch' = bs /\ seen' = epoch
    /\ request' = noRequest /\ dispatched' = {}
    /\ UNCHANGED <<policy, epoch, poll, eligible>>

\* P-NEIA-02. The fixed read-only request never carries a project, key or question.
Fetch ==
    /\ phase = "listed" /\ policy = on /\ seen = epoch
    /\ phase' = "fetching" /\ request' = publicRequest
    /\ UNCHANGED <<policy, epoch, poll, lastPoll, batch, seen, eligible, dispatched>>

FinishFetch(ok) ==
    /\ phase = "fetching" /\ phase' = IF ok THEN "ready" ELSE "idle"
    /\ UNCHANGED <<policy, epoch, poll, lastPoll, batch, seen, eligible, request, dispatched>>

Dispatch(b) ==
    /\ phase = "ready" /\ policy = on /\ seen = epoch /\ b \in batch \ dispatched
    /\ dispatched' = dispatched \cup {b}
    /\ UNCHANGED <<policy, epoch, poll, lastPoll, phase, batch, seen, eligible, request>>

Stop ==
    /\ phase # "idle"
    /\ phase' = "idle"
    /\ UNCHANGED <<policy, epoch, poll, lastPoll, batch, seen, eligible, request, dispatched>>

Next ==
    \/ Toggle \/ PollClock \/ Fetch \/ Stop
    \/ \E es \in SUBSET Boards : Refresh(es)
    \/ \E bs \in SUBSET Boards : ListDue(bs)
    \/ \E ok \in BOOLEAN : FinishFetch(ok)
    \/ \E board \in Boards : Dispatch(board)

Spec == Init /\ [][Next]_vars
Consistent ==
    /\ policy \in {off, on} /\ epoch \in 0..MaxEpoch /\ seen \in 0..epoch
    /\ poll \in 1..MaxPoll /\ lastPoll \in 0..poll
    /\ batch \subseteq Boards /\ dispatched \subseteq batch /\ eligible \subseteq Boards
    /\ Cardinality(batch) <= MaxBatch
    /\ request \in {noRequest, publicRequest}
    /\ (phase \in {"fetching", "ready"} => request = publicRequest)

SafeStep ==
    /\ (phase # "fetching" /\ phase' = "fetching" =>
             phase = "listed" /\ policy = on /\ seen = epoch /\ request' = publicRequest)
    /\ (~(dispatched' \subseteq dispatched) =>
             phase = "ready" /\ policy = on /\ seen = epoch
             /\ Cardinality(dispatched') = Cardinality(dispatched) + 1)
    /\ (phase # "listed" /\ phase' = "listed" =>
             lastPoll' > lastPoll /\ batch' \subseteq eligible)

Safety == [][SafeStep]_vars
==========================================================================
