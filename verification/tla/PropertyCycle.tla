--------------------------- MODULE PropertyCycle ---------------------------
(* The property cycle of a Brain on a Grid (port piece P4 PR 8c), both Brains.
   brain/src/noesis_brain/rpc/handler.py   _should_run_property_cycle, _run_property_cycle
   brain-rs/server/src/property.rs
   A cycle starts only when the Nous has switched the cycle on, none runs, and a hundred ticks
   have passed since the last start (or the Grid's count went back down). It asks the model; at
   most one write is sent. The Grid takes it, refuses it, or the answer is lost, in which case it
   may or may not have carried the write out. What the Nous remembers is what the Grid said.
   P-PROPERTY-04: one cycle at a time, Every ticks apart, and at most one write a cycle.
   P-PROPERTY-05: a write is remembered as done only if the Grid carried it out and as refused
                  only if it did not; a lost answer is remembered as unknown.
   P-PROPERTY-06: with the cycle switched off no cycle starts. *)
EXTENDS Integers, FiniteSets

CONSTANTS Slots, MaxCycles, Every, MaxTick

VARIABLES tick, last, enabled,
          state,     \* per slot: "idle", "asking", "sending"
          cur,       \* per slot: the cycle it runs
          count,     \* cycles started
          sent,      \* per cycle: writes sent
          effect,    \* per cycle: the Grid carried the write out
          told,      \* per cycle: what the Nous remembers of it
          early,     \* a cycle started inside the spacing
          offStart   \* a cycle started while switched off

vars == <<tick, last, enabled, state, cur, count, sent, effect, told, early, offStart>>
Cycles == 1..MaxCycles
NoLast == -1
Told == {"none", "done", "refused", "unknown"}

Init == /\ tick = 0 /\ last = NoLast /\ enabled \in BOOLEAN
        /\ state = [s \in Slots |-> "idle"] /\ cur = [s \in Slots |-> 0] /\ count = 0
        /\ sent = [n \in Cycles |-> 0] /\ effect = [n \in Cycles |-> FALSE]
        /\ told = [n \in Cycles |-> "none"] /\ early = FALSE /\ offStart = FALSE

Free == \A s \in Slots : state[s] = "idle"
Spaced == last = NoLast \/ tick < last \/ tick - last >= Every

Starts(s) == /\ state[s] = "idle" /\ Free /\ count < MaxCycles /\ Spaced
             /\ enabled   \* the guard under test: drop it and OffMeansNoStart fails
             /\ count' = count + 1 /\ cur' = [cur EXCEPT ![s] = count + 1]
             /\ state' = [state EXCEPT ![s] = "asking"] /\ last' = tick
             /\ early' = (early \/ (last # NoLast /\ tick >= last /\ tick - last < Every))
             /\ offStart' = (offStart \/ ~enabled)
             /\ UNCHANGED <<tick, enabled, sent, effect, told>>

\* Nothing to send: no stage applies, no usable answer, an answer that is "none" or not offered.
Declines(s) == /\ state[s] = "asking" /\ state' = [state EXCEPT ![s] = "idle"]
               /\ UNCHANGED <<tick, last, enabled, cur, count, sent, effect, told, early, offStart>>

Sends(s) == /\ state[s] = "asking" /\ state' = [state EXCEPT ![s] = "sending"]
            /\ sent' = [sent EXCEPT ![cur[s]] = @ + 1]
            /\ UNCHANGED <<tick, last, enabled, cur, count, effect, told, early, offStart>>

\* The Grid takes it, refuses it, or does not answer (it may have carried it out all the same).
Answers(s, reply, did) ==
    /\ state[s] = "sending" /\ state' = [state EXCEPT ![s] = "idle"]
    /\ effect' = [effect EXCEPT ![cur[s]] = IF reply = "taken" THEN TRUE ELSE IF reply = "refused" THEN FALSE ELSE did]
    /\ told' = [told EXCEPT ![cur[s]] = CASE reply = "taken" -> "done" [] reply = "refused" -> "refused" [] OTHER -> "unknown"]
    /\ UNCHANGED <<tick, last, enabled, cur, count, sent, early, offStart>>

Switches == /\ enabled' = ~enabled
            /\ UNCHANGED <<tick, last, state, cur, count, sent, effect, told, early, offStart>>

Ticks == /\ tick < MaxTick /\ tick' = tick + 1
         /\ UNCHANGED <<last, enabled, state, cur, count, sent, effect, told, early, offStart>>

\* The Grid restarts: its count starts again from 0; the Brain's marker is left (a count below it also starts a cycle).
Restarts == /\ tick > 0 /\ tick' = 0
            /\ UNCHANGED <<last, enabled, state, cur, count, sent, effect, told, early, offStart>>

Next == \/ Ticks \/ Restarts \/ Switches
        \/ \E s \in Slots : Starts(s) \/ Declines(s) \/ Sends(s)
        \/ \E s \in Slots, r \in {"taken", "refused", "lost"}, b \in BOOLEAN : Answers(s, r, b)

\* A running cycle always ends: the model answers or the call times out, the Grid answers or the
\* request times out (that is the lost answer).
Finishes(s) == Declines(s) \/ Sends(s) \/ \E r \in {"taken", "refused", "lost"}, b \in BOOLEAN : Answers(s, r, b)
Spec == Init /\ [][Next]_vars /\ \A s \in Slots : WF_vars(Finishes(s))

TypeOK == /\ tick \in 0..MaxTick /\ last \in NoLast..MaxTick /\ enabled \in BOOLEAN
          /\ state \in [Slots -> {"idle", "asking", "sending"}] /\ count \in 0..MaxCycles
          /\ sent \in [Cycles -> 0..1] /\ told \in [Cycles -> Told]
OneAtATime == Cardinality({s \in Slots : state[s] # "idle"}) <= 1
AtMostOneWrite == \A n \in Cycles : sent[n] <= 1
SpacedStarts == early = FALSE
OffMeansNoStart == offStart = FALSE
Truthful == \A n \in Cycles : /\ (told[n] = "done" => effect[n])
                              /\ (told[n] = "refused" => ~effect[n])
\* A write the Grid carried out is never remembered as refused, and one it did not carry out never as done.
NeverMisremembered == \A n \in Cycles : (effect[n] /\ sent[n] = 1 /\ told[n] # "none") => told[n] \in {"done", "unknown"}

CycleEnds == \A s \in Slots : (state[s] = "asking") ~> (state[s] = "idle")
=============================================================================
