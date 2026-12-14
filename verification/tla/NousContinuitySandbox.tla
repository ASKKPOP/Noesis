----------------------- MODULE NousContinuitySandbox -----------------------
EXTENDS Naturals

CONSTANTS MaxTick, AgeLimit, LeaseTicks
VARIABLES state, previous, eligible, receiverAvailable, action
vars == <<state, previous, eligible, receiverAvailable, action>>

Phases == {"queued", "claimed", "done"}
Actions == {"initial", "idle", "competitor", "claim", "receipt", "retry", "wait", "replay"}
Interruptions == {"after claim", "after effect", "none"}
States == [tick : 0..MaxTick, phase : Phases, leaseEnd : 0..(MaxTick + LeaseTicks), effects : 0..2]

Init ==
    /\ state = [tick |-> 0, phase |-> "queued", leaseEnd |-> 0, effects |-> 0]
    /\ previous = state
    /\ eligible = FALSE
    /\ receiverAvailable = FALSE
    /\ action = "initial"

\* A single tracked stable effect ID represents any one effect in the fictional receiver.
ApplyEffect(count) == IF count = 0 THEN 1 ELSE count

\* The oldest tracked job is due at tick zero. The competing priority arrival is
\* represented by its presence at a tick, not by an unbounded queue of unrelated jobs.
SelectOld(tick, competing) == tick >= AgeLimit \/ ~competing

Advance(active, competing, available, interruption) ==
    /\ state.tick < MaxTick
    /\ previous' = state
    /\ eligible' = active
    /\ receiverAvailable' = available
    /\ LET tick == state.tick + 1
           next == [state EXCEPT !.tick = tick]
       IN CASE ~active -> /\ state' = next /\ action' = "idle"
          [] state.phase = "queued" /\ SelectOld(tick, competing) ->
              IF ~available THEN /\ state' = next /\ action' = "wait"
              ELSE
                  /\ state' = [next EXCEPT
                       !.phase = IF interruption = "none" THEN "done" ELSE "claimed",
                       !.leaseEnd = IF interruption = "none" THEN 0 ELSE tick + LeaseTicks,
                       !.effects = IF interruption = "after claim" THEN @ ELSE ApplyEffect(@)]
                  /\ action' = "claim"
          [] state.phase = "queued" -> /\ state' = next /\ action' = "competitor"
          [] state.phase = "claimed" /\ tick >= state.leaseEnd ->
              IF ~available THEN /\ state' = next /\ action' = "wait"
              ELSE IF state.effects > 0 THEN
                  /\ state' = [next EXCEPT !.phase = "done", !.leaseEnd = 0] /\ action' = "receipt"
              ELSE /\ state' = [next EXCEPT !.phase = "done", !.leaseEnd = 0, !.effects = ApplyEffect(@)]
                   /\ action' = "retry"
          [] OTHER -> /\ state' = next /\ action' = "idle"

Replay ==
    /\ state.effects > 0
    /\ state' = [state EXCEPT !.effects = ApplyEffect(@)]
    /\ previous' = state
    /\ eligible' = FALSE
    /\ receiverAvailable' = TRUE
    /\ action' = "replay"

End == /\ state.tick = MaxTick /\ UNCHANGED vars

Next ==
    \/ \E active, competing, available \in BOOLEAN, interruption \in Interruptions :
         Advance(active, competing, available, interruption)
    \/ Replay
    \/ End

Spec == Init /\ [][Next]_vars

TypeOK ==
    /\ state \in States /\ previous \in States
    /\ eligible \in BOOLEAN /\ receiverAvailable \in BOOLEAN /\ action \in Actions

\* P-CONTINUITYSIM-01
AtMostOneEffect == /\ state.effects <= 1 /\ state.effects >= previous.effects

\* P-CONTINUITYSIM-02. Each obligation is on the first eligible worker tick that
\* meets its bound, independently of prior unavailable ticks or priority arrivals.
AgedPendingWins ==
    (eligible /\ receiverAvailable /\ previous.phase = "queued" /\ state.tick >= AgeLimit) =>
        action = "claim"

ExpiredClaimIsReexamined ==
    (eligible /\ previous.phase = "claimed" /\ state.tick >= previous.leaseEnd) =>
       IF ~receiverAvailable THEN
           /\ action = "wait" /\ state.phase = "claimed" /\ state.effects = previous.effects
       ELSE IF previous.effects > 0 THEN
           /\ action = "receipt" /\ state.phase = "done" /\ state.effects = previous.effects
       ELSE /\ action = "retry" /\ state.phase = "done" /\ state.effects = 1
=============================================================================
