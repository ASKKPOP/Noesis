------------------------- MODULE ClaudeTemperature -------------------------
(* The Brain's Claude adapter and models that refuse `temperature` (2026-12-02: Sonnet 5.5
   answered 400 "`temperature` is deprecated for this model" and every reply failed).
   brain/src/noesis_brain/llm/claude.py  ClaudeAdapter._create / rejects_temperature
   The model is chosen freely (takes temperature or refuses it) and any call may also fail for
   another reason. P-CLAUDETEMP-01: a model that takes temperature always gets it; a refusal is
   retried once without it and remembered; other failures are never retried; a reply comes back
   unless another failure happened. *)
EXTENDS Naturals

CONSTANT MaxCalls

VARIABLES
    refuses,     \* the model refuses `temperature` (fixed for the adapter's life)
    omit,        \* the adapter has learned to leave it out
    phase,       \* "idle" | "sent" | "retry"
    withTemp,    \* the call in flight carries temperature
    retries,     \* retries made so far
    sentTempToTaker, \* a model that takes temperature was ever sent a call without it
    calls

vars == <<refuses, omit, phase, withTemp, retries, sentTempToTaker, calls>>

Init == refuses \in BOOLEAN /\ omit = FALSE /\ phase = "idle" /\ withTemp = FALSE
        /\ retries = 0 /\ sentTempToTaker = FALSE /\ calls = 0

\* generate(): one call, with temperature unless the adapter has learned to omit it.
Send == phase = "idle" /\ calls < MaxCalls /\ calls' = calls + 1 /\ phase' = "sent"
    /\ withTemp' = ~omit /\ sentTempToTaker' = (sentTempToTaker \/ (omit /\ ~refuses))
    /\ UNCHANGED <<refuses, omit, retries>>

\* The API answers.
Ok == phase \in {"sent", "retry"} /\ ~(refuses /\ withTemp) /\ phase' = "idle"
    /\ UNCHANGED <<refuses, omit, withTemp, retries, sentTempToTaker, calls>>
OtherFailure == phase \in {"sent", "retry"} /\ phase' = "idle"          \* reported, not retried
    /\ UNCHANGED <<refuses, omit, withTemp, retries, sentTempToTaker, calls>>
Refused == phase = "sent" /\ refuses /\ withTemp                          \* 400 about temperature
    /\ omit' = TRUE /\ phase' = "retry" /\ withTemp' = FALSE /\ retries' = retries + 1
    /\ UNCHANGED <<refuses, sentTempToTaker, calls>>

Next == Send \/ Ok \/ OtherFailure \/ Refused
Spec == Init /\ [][Next]_vars

TypeOK == refuses \in BOOLEAN /\ omit \in BOOLEAN /\ phase \in {"idle", "sent", "retry"}
          /\ withTemp \in BOOLEAN /\ retries \in 0..MaxCalls /\ calls \in 0..MaxCalls
\* A model that takes temperature always gets it.
TakerAlwaysGetsTemperature == ~sentTempToTaker /\ (omit => refuses)
\* At most one retry over the adapter's life.
AtMostOneRetry == retries <= 1
\* A retry never carries temperature (it would be refused again).
RetryHasNoTemperature == phase = "retry" => ~withTemp
=============================================================================
