------------------------- MODULE NousEiaDispatch -------------------------
EXTENDS Naturals, FiniteSets
CONSTANTS Boards, Origins, MaxBatch, MaxEpoch, MaxPoll
VARIABLES origin, policy, epoch, poll, lastPoll, phase, batch, seen, eligible, request, outcome, dispatched
vars == <<origin, policy, epoch, poll, lastPoll, phase, batch, seen, eligible, request, outcome, dispatched>>
off == "off"
on == "automatic"
noRequest == [origin |-> "", path |-> <<>>, method |-> "", input |-> <<>>,
              bearer |-> FALSE, followsRedirects |-> FALSE]
publicRequest == [origin |-> origin, path |-> <<"/api/v1/research/eia">>, method |-> "GET",
                  input |-> <<>>, bearer |-> FALSE, followsRedirects |-> FALSE]
saveRequest(b) == [origin |-> origin, path |-> <<"/api/v1/project-boards/", b, "/eia">>,
                   method |-> "POST", input |-> <<b>>, bearer |-> TRUE, followsRedirects |-> FALSE]

Init ==
    /\ origin \in Origins
    /\ policy = on /\ epoch = 0 /\ poll = 1 /\ lastPoll = 0
    /\ phase = "idle" /\ batch = {} /\ seen = 0
    /\ eligible = {} /\ request = noRequest /\ dispatched = {}
    /\ outcome = "none"

Toggle ==
    /\ epoch < MaxEpoch
    /\ policy' = IF policy = on THEN off ELSE on
    /\ epoch' = epoch + 1
    /\ UNCHANGED <<poll, lastPoll, phase, batch, seen, eligible, request, outcome, dispatched>>

PollClock ==
    /\ poll < MaxPoll /\ poll' = poll + 1
    /\ UNCHANGED <<policy, epoch, lastPoll, phase, batch, seen, eligible, request, outcome, dispatched>>

Refresh(es) ==
    /\ eligible' = es
    /\ UNCHANGED <<policy, epoch, poll, lastPoll, phase, batch, seen, request, outcome, dispatched>>

ListDue(bs) ==
    /\ phase = "idle" /\ policy = on /\ poll > lastPoll
    /\ bs \subseteq eligible /\ Cardinality(bs) \in 1..MaxBatch
    /\ phase' = "listed" /\ lastPoll' = poll /\ batch' = bs /\ seen' = epoch
    /\ request' = noRequest /\ dispatched' = {}
    /\ outcome' = "none"
    /\ UNCHANGED <<policy, epoch, poll, eligible>>

\* P-NEIA-02. The fixed read-only request never carries a project, key or question.
Fetch ==
    /\ phase = "listed" /\ policy = on /\ seen = epoch
    /\ phase' = "fetching" /\ request' = publicRequest
    /\ UNCHANGED <<policy, epoch, poll, lastPoll, batch, seen, eligible, outcome, dispatched>>

FinishFetch(result) ==
    /\ phase = "fetching" /\ phase' = IF result = "valid" THEN "ready" ELSE "idle"
    /\ outcome' = result
    /\ UNCHANGED <<policy, epoch, poll, lastPoll, batch, seen, eligible, request, dispatched>>

Dispatch(b) ==
    /\ phase = "ready" /\ policy = on /\ seen = epoch /\ b \in batch \ dispatched
    /\ dispatched' = dispatched \cup {b}
    /\ request' = saveRequest(b)
    /\ UNCHANGED <<policy, epoch, poll, lastPoll, phase, batch, seen, eligible, outcome>>

Stop ==
    /\ phase # "idle"
    /\ phase' = "idle"
    /\ UNCHANGED <<policy, epoch, poll, lastPoll, batch, seen, eligible, request, outcome, dispatched>>

Next ==
    /\ UNCHANGED origin
    /\ \/ Toggle \/ PollClock \/ Fetch \/ Stop
       \/ \E es \in SUBSET Boards : Refresh(es)
       \/ \E bs \in SUBSET Boards : ListDue(bs)
       \/ \E result \in {"valid", "failed", "redirect"} : FinishFetch(result)
       \/ \E board \in Boards : Dispatch(board)

Spec == Init /\ [][Next]_vars
Consistent ==
    /\ policy \in {off, on} /\ epoch \in 0..MaxEpoch /\ seen \in 0..epoch
    /\ poll \in 1..MaxPoll /\ lastPoll \in 0..poll
    /\ batch \subseteq Boards /\ dispatched \subseteq batch /\ eligible \subseteq Boards
    /\ Cardinality(batch) <= MaxBatch
    /\ request \in {noRequest, publicRequest} \cup {saveRequest(b) : b \in dispatched}
    /\ (phase = "fetching" => request = publicRequest)

SafeStep ==
    /\ (phase # "fetching" /\ phase' = "fetching" =>
             phase = "listed" /\ policy = on /\ seen = epoch /\ request' = publicRequest)
    /\ (~(dispatched' \subseteq dispatched) =>
             phase = "ready" /\ policy = on /\ seen = epoch
             /\ Cardinality(dispatched') = Cardinality(dispatched) + 1)
    /\ (phase # "listed" /\ phase' = "listed" =>
             lastPoll' > lastPoll /\ batch' \subseteq eligible)

Safety == [][SafeStep]_vars

\* P-DIRECT-01. The public read and protected save share the configured Grid origin.
DirectStep ==
    /\ (phase # "fetching" /\ phase' = "fetching" =>
             request'.origin = origin /\ request'.path = <<"/api/v1/research/eia">>
             /\ request'.method = "GET" /\ request'.input = <<>>
             /\ ~request'.bearer /\ ~request'.followsRedirects)
    /\ ((dispatched' \ dispatched) # {} =>
             /\ outcome = "valid"
             /\ request'.origin = origin /\ request'.method = "POST"
             /\ request'.bearer /\ ~request'.followsRedirects
             /\ \E b \in dispatched' \ dispatched :
                   request'.path = <<"/api/v1/project-boards/", b, "/eia">>)

DirectSafety == [][DirectStep]_vars
==========================================================================
