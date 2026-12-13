-------------------------- MODULE BrainChatStream --------------------------
(* Stream disconnect cancellation + chat turn mutex (P-CHATSTREAM-01..02).

   Models:
     brain/src/noesis_brain/http/local_chat.py  handle_local_chat_stream, handle_local_chat_stop
     brain/src/noesis_brain/rpc/handler.py      BrainHandler.local_chat (_chat_lock, request_chat_stop)

   Invariants:
     - ChatMutex: at most one chat turn runs at a time (serialized by _chat_lock).
     - NoToolAfterDisconnect: no tool step starts after client disconnect or /local/chat/stop is observed.
     - StreamingFlagAccurate: _chat_streaming stays TRUE until the active streamed turn has actually finished.
*)
EXTENDS Integers, FiniteSets

CONSTANTS MaxSteps

Clients == {1, 2}
States == {"idle", "waiting_lock", "running", "stopping", "done"}

VARIABLES
    state,          \* [Clients -> States]
    lockOwner,      \* 0 (unlocked) or c \in Clients
    chatStop,       \* handler._chat_stop (lock-free stop flag)
    stopObserved,   \* whether stop/disconnect has been signaled for the active lockOwner
    activeStreams,  \* handler._active_chat_streams
    chatStreaming,  \* handler._chat_streaming
    disconnected,   \* [Clients -> BOOLEAN]
    toolAfterStop,  \* safety violation latch: TRUE iff a tool started after disconnect/stop
    step            \* bounded step counter for finite model checking

vars == <<state, lockOwner, chatStop, stopObserved, activeStreams, chatStreaming, disconnected, toolAfterStop, step>>

Init ==
    /\ state = [c \in Clients |-> "idle"]
    /\ lockOwner = 0
    /\ chatStop = FALSE
    /\ stopObserved = FALSE
    /\ activeStreams = 0
    /\ chatStreaming = FALSE
    /\ disconnected = [c \in Clients |-> FALSE]
    /\ toolAfterStop = FALSE
    /\ step = 0

\* A client opens POST /local/chat/stream.
StartStream(c) ==
    /\ step < MaxSteps
    /\ state[c] = "idle"
    /\ state' = [state EXCEPT ![c] = "waiting_lock"]
    /\ activeStreams' = activeStreams + 1
    /\ chatStreaming' = TRUE
    /\ step' = step + 1
    /\ UNCHANGED <<lockOwner, chatStop, stopObserved, disconnected, toolAfterStop>>

\* A waiting stream acquires BrainHandler._chat_lock and begins its turn.
AcquireLock(c) ==
    /\ step < MaxSteps
    /\ state[c] = "waiting_lock"
    /\ lockOwner = 0
    /\ ~disconnected[c]
    /\ lockOwner' = c
    /\ state' = [state EXCEPT ![c] = "running"]
    /\ chatStop' = FALSE
    /\ stopObserved' = FALSE
    /\ step' = step + 1
    /\ UNCHANGED <<activeStreams, chatStreaming, disconnected, toolAfterStop>>

\* The active turn starts a tool iteration (guarded by ~chatStop /\ ~disconnected[c]).
RunToolStep(c) ==
    /\ step < MaxSteps
    /\ state[c] = "running"
    /\ lockOwner = c
    /\ ~chatStop
    /\ ~disconnected[c]
    /\ toolAfterStop' = (toolAfterStop \/ stopObserved)
    /\ step' = step + 1
    /\ UNCHANGED <<state, lockOwner, chatStop, stopObserved, activeStreams, chatStreaming, disconnected>>

\* Client disconnects while streaming: sets chatStop and cancels task BEFORE awaiting task;
\* chatStreaming remains TRUE until FinishStream(c).
ClientDisconnect(c) ==
    /\ step < MaxSteps
    /\ state[c] \in {"waiting_lock", "running"}
    /\ ~disconnected[c]
    /\ disconnected' = [disconnected EXCEPT ![c] = TRUE]
    /\ state' = [state EXCEPT ![c] = "stopping"]
    /\ chatStop' = TRUE
    /\ stopObserved' = IF lockOwner = c THEN TRUE ELSE stopObserved
    /\ step' = step + 1
    /\ UNCHANGED <<lockOwner, activeStreams, chatStreaming, toolAfterStop>>

\* POST /local/chat/stop: lock-free signal while chatStreaming is TRUE.
PostStop ==
    /\ step < MaxSteps
    /\ chatStreaming
    /\ ~chatStop
    /\ chatStop' = TRUE
    /\ stopObserved' = IF lockOwner # 0 THEN TRUE ELSE stopObserved
    /\ step' = step + 1
    /\ UNCHANGED <<state, lockOwner, activeStreams, chatStreaming, disconnected, toolAfterStop>>

\* Active or stopping stream finishes its task: releases _chat_lock (if held),
\* decrements activeStreams, and only NOW clears chatStreaming if activeStreams' = 0.
FinishStream(c) ==
    /\ step < MaxSteps
    /\ state[c] \in {"running", "stopping"}
    /\ state' = [state EXCEPT ![c] = "done"]
    /\ lockOwner' = IF lockOwner = c THEN 0 ELSE lockOwner
    /\ stopObserved' = IF lockOwner = c THEN FALSE ELSE stopObserved
    /\ activeStreams' = activeStreams - 1
    /\ chatStreaming' = (activeStreams - 1 > 0)
    /\ step' = step + 1
    /\ UNCHANGED <<chatStop, disconnected, toolAfterStop>>

\* Terminal stuttering state so TLC checks deadlock freedom without -deadlock.
Done ==
    /\ (step = MaxSteps \/ \A c \in Clients : state[c] = "done")
    /\ UNCHANGED vars

Next ==
    \/ \E c \in Clients : StartStream(c) \/ AcquireLock(c) \/ RunToolStep(c) \/ ClientDisconnect(c) \/ FinishStream(c)
    \/ PostStop
    \/ Done

Spec == Init /\ [][Next]_vars

TypeOK ==
    /\ state \in [Clients -> States]
    /\ lockOwner \in {0} \cup Clients
    /\ chatStop \in BOOLEAN
    /\ stopObserved \in BOOLEAN
    /\ activeStreams \in 0..Cardinality(Clients)
    /\ chatStreaming \in BOOLEAN
    /\ disconnected \in [Clients -> BOOLEAN]
    /\ toolAfterStop \in BOOLEAN
    /\ step \in 0..MaxSteps

\* P-CHATSTREAM-02: At most one chat turn runs at any instant.
ChatMutex ==
    /\ Cardinality({c \in Clients : state[c] = "running"}) <= 1
    /\ (lockOwner # 0 => state[lockOwner] \in {"running", "stopping"})
    /\ (\A c \in Clients : state[c] = "running" => lockOwner = c)

\* P-CHATSTREAM-01: No tool step ever starts after disconnect or /local/chat/stop was observed.
NoToolAfterDisconnect == ~toolAfterStop

\* P-CHATSTREAM-01: _chat_streaming stays TRUE for the entire lifetime of any active/stopping stream.
StreamingFlagAccurate ==
    /\ (chatStreaming <=> activeStreams > 0)
    /\ (\A c \in Clients : state[c] \in {"waiting_lock", "running", "stopping"} => chatStreaming)

=============================================================================
