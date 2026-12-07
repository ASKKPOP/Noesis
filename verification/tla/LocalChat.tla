----------------------------- MODULE LocalChat -----------------------------
(* The Rust Brain's chat and local-AI routes for the Mac app (port piece P1 step 2, D-V3-42).
   brain-rs/server/src/http.rs   handle, chat, local_ai (the gate, the request checks)
   brain-rs/server/src/brain.rs  Brain::chat (triggers, the model call, settling, the memory)
   brain-rs/server/src/llm.rs    Router::generate, Claude::create (tiers, SDK retries)
   Several turns are in flight at once and interleave, as aiohttp and tokio interleave them.
   Each turn is sent with any method and secret and a body that passes the checks or not;
   the model server answers each call in any way: not up, an LLMError, an unreadable reply,
   another failure, a reply with text or an empty one; a Claude call may be retried.
   The mood is one emotion in steps of 0.05 (Cap = 1.0); a trigger adds Trig steps.
   P-LOCALCHAT-01: nothing reaches the model, the mood or the memories unless the gate passes.
   P-LOCALCHAT-02: one memory per turn answered with text, none otherwise.
   P-LOCALCHAT-04: the primary model, then the large one; at most MaxAttempts sends a call.
   P-LOCALCHAT-05: triggers once before the model; settled once per readable reply; bounded. *)
EXTENDS Integers, Sequences, FiniteSets

CONSTANTS Turns, Cap, Trig, MaxTriggers, MaxAttempts

Phases == {"new", "asking", "done"}
Tiers == {"primary", "large"}
Statuses == {0, 200, 400, 401, 405, 500, 503}
\* How one model call ends.
Ends == {"down", "llm_error", "crash", "unreadable", "said", "silent"}

VARIABLES turn, mood, memories, settled

vars == <<turn, mood, memories, settled>>

Turn == [phase : Phases, status : Statuses, tier : Tiers, asks : 0..2, attempts : 0..MaxAttempts,
         gate : BOOLEAN, said : BOOLEAN, triggered : BOOLEAN]

Init ==
    /\ turn = [t \in Turns |-> [phase |-> "new", status |-> 0, tier |-> "primary", asks |-> 0, attempts |-> 0,
                                gate |-> FALSE, said |-> FALSE, triggered |-> FALSE]]
    /\ mood = 0
    /\ memories = <<>>
    /\ settled = 0

Min(a, b) == IF a < b THEN a ELSE b
Max(a, b) == IF a > b THEN a ELSE b

Finish(t, status) == turn' = [turn EXCEPT ![t].phase = "done", ![t].status = status]

\* A request arrives. Routing (405), then the secret (401), then the body (400 or 413);
\* only then do the message's triggers move the mood, and the model is asked.
Arrive(t) ==
    /\ turn[t].phase = "new"
    /\ \E post \in BOOLEAN, secret \in BOOLEAN, valid \in BOOLEAN, k \in 0..MaxTriggers :
        IF ~post THEN Finish(t, 405) /\ UNCHANGED <<mood, memories, settled>>
        ELSE IF ~secret THEN Finish(t, 401) /\ UNCHANGED <<mood, memories, settled>>
        ELSE IF ~valid THEN Finish(t, 400) /\ UNCHANGED <<mood, memories, settled>>
        ELSE /\ turn' = [turn EXCEPT ![t].phase = "asking", ![t].gate = TRUE, ![t].triggered = TRUE]
             /\ mood' = Min(Cap, mood + k * Trig)
             /\ UNCHANGED <<memories, settled>>

\* A Claude call the SDK sends again (408, 409, 429, 5xx, a transport failure, x-should-retry).
Retry(t) ==
    /\ turn[t].phase = "asking"
    /\ turn[t].attempts + 1 < MaxAttempts
    /\ turn' = [turn EXCEPT ![t].attempts = @ + 1]
    /\ UNCHANGED <<mood, memories, settled>>

\* The current tier's model is asked (or found not up) and the call ends one way.
Ask(t) ==
    /\ turn[t].phase = "asking"
    /\ \E e \in Ends :
        LET asked == IF e = "down" THEN turn[t].asks ELSE turn[t].asks + 1
        IN
        IF e \in {"down", "llm_error"} THEN
            IF turn[t].tier = "primary"
            THEN /\ turn' = [turn EXCEPT ![t].tier = "large", ![t].asks = asked, ![t].attempts = 0]
                 /\ UNCHANGED <<mood, memories, settled>>
            ELSE /\ turn' = [turn EXCEPT ![t].phase = "done", ![t].status = 503, ![t].asks = asked]
                 /\ UNCHANGED <<mood, memories, settled>>
        ELSE IF e \in {"crash", "unreadable"} THEN
            /\ turn' = [turn EXCEPT ![t].phase = "done", ![t].status = 500, ![t].asks = asked]
            /\ UNCHANGED <<mood, memories, settled>>
        ELSE
            /\ turn' = [turn EXCEPT ![t].phase = "done", ![t].status = 200, ![t].asks = asked, ![t].said = (e = "said")]
            /\ mood' = Max(0, mood - 1)
            /\ settled' = settled + 1
            /\ memories' = IF e = "said" THEN Append(memories, t) ELSE memories

Next == \E t \in Turns : Arrive(t) \/ Retry(t) \/ Ask(t)

Spec == Init /\ [][Next]_vars /\ \A t \in Turns : WF_vars(Arrive(t)) /\ WF_vars(Ask(t))

Range(s) == {s[i] : i \in DOMAIN s}

TypeOK ==
    /\ turn \in [Turns -> Turn]
    /\ mood \in 0..Cap
    /\ memories \in Seq(Turns)
    /\ settled \in 0..Cardinality(Turns)

\* P-LOCALCHAT-01: the model is asked, and the mood moved, only for a turn through the gate.
GateBeforeModel ==
    \A t \in Turns :
        /\ (turn[t].asks > 0 \/ turn[t].phase = "asking" \/ turn[t].triggered) => turn[t].gate
        /\ turn[t].status \in {400, 401, 405} => (turn[t].asks = 0 /\ ~turn[t].triggered /\ t \notin Range(memories))

\* P-LOCALCHAT-01 / -05: only accepted turns move the mood — it never exceeds what their
\* trigger words could add, so a refused request leaves it where it was.
MoodOnlyFromAcceptedTurns ==
    mood <= MaxTriggers * Trig * Cardinality({t \in Turns : turn[t].triggered})

\* P-LOCALCHAT-02: a memory for exactly the turns answered 200 with text, each once.
OneMemoryPerAnsweredTurn ==
    /\ Len(memories) = Cardinality(Range(memories))
    /\ \A t \in Turns : t \in Range(memories) <=> (turn[t].status = 200 /\ turn[t].said)

\* P-LOCALCHAT-04: two tiers at most, in order; 503 only once the large one was tried.
RouterOrder ==
    \A t \in Turns :
        /\ turn[t].asks <= 2
        /\ turn[t].attempts < MaxAttempts
        /\ turn[t].status = 503 => turn[t].tier = "large"

\* P-LOCALCHAT-05: the mood stays in range and is settled once per readable reply.
MoodSettledOncePerReply ==
    /\ mood \in 0..Cap
    /\ settled = Cardinality({t \in Turns : turn[t].status = 200})

\* Every turn is answered.
AllAnswered == <>(\A t \in Turns : turn[t].phase = "done")
=============================================================================
