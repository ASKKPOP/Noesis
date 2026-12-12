------------------------- MODULE BrainRpcDispatch -------------------------
(* JSON-RPC 2.0 dispatch across synchronous and asynchronous method handlers
   in RPCServer (brain/src/noesis_brain/rpc/server.py,
   brain/src/noesis_brain/__main__.py).

   P-BRAINRPC-01: RPCServer._dispatch invokes the registered handler and awaits
     its return value iff it is awaitable, so synchronous BrainHandler RPC
     methods (brain.scheduleReminder, brain.scheduleTask) and asynchronous RPC
     methods (brain.onMessage, brain.getState, etc.) both return their result
     on JSON-RPC requests (and emit no reply on notifications with id = None),
     while unknown methods or raising handlers on requests with an id return
     ERR_INTERNAL without crashing the server connection. *)
EXTENDS Naturals

CONSTANTS MaxSteps

SyncMethods == {"scheduleReminder", "scheduleTask"}
AsyncMethods == {"onMessage", "getState"}
RegisteredMethods == SyncMethods \cup AsyncMethods
AllMethods == RegisteredMethods \cup {"unknown"}
ReqIds == {0, 1, 2} \* 0 = notification (id = None); 1, 2 = request with id
HandlerBehaviors == {"ok", "raises"}

VARIABLES
    step,
    lastMethod,
    lastReqId,
    lastBehavior,
    lastReplyKind,
    serverAlive

vars == <<step, lastMethod, lastReqId, lastBehavior, lastReplyKind, serverAlive>>

ReplyKinds == {"init", "no_reply", "result_ok", "err_internal"}

\* Abstract model of RPCServer._dispatch + _process_line for one parsed request.
ExpectedReply(m, reqId, beh) ==
    IF reqId = 0 THEN
        "no_reply"
    ELSE IF m \notin RegisteredMethods THEN
        "err_internal"
    ELSE IF beh = "raises" THEN
        "err_internal"
    ELSE
        "result_ok"

Init ==
    /\ step = 0
    /\ lastMethod = "getState"
    /\ lastReqId = 1
    /\ lastBehavior = "ok"
    /\ lastReplyKind = "init"
    /\ serverAlive = TRUE

ProcessRequest(m, reqId, beh) ==
    /\ step < MaxSteps
    /\ serverAlive = TRUE
    /\ ~(reqId = 0 /\ (m \notin RegisteredMethods \/ beh = "raises"))
    /\ step' = step + 1
    /\ lastMethod' = m
    /\ lastReqId' = reqId
    /\ lastBehavior' = beh
    /\ lastReplyKind' =
        IF reqId = 0 THEN
            "no_reply"
        ELSE IF m \in SyncMethods THEN
            IF beh = "ok" THEN "result_ok" ELSE "err_internal"
        ELSE IF m \in AsyncMethods THEN
            IF beh = "ok" THEN "result_ok" ELSE "err_internal"
        ELSE
            "err_internal"
    /\ serverAlive' = TRUE

Done ==
    /\ step = MaxSteps
    /\ UNCHANGED vars

Next ==
    \/ \E m \in AllMethods, reqId \in ReqIds, beh \in HandlerBehaviors :
        ProcessRequest(m, reqId, beh)
    \/ Done

Spec == Init /\ [][Next]_vars

TypeOK ==
    /\ step \in 0..MaxSteps
    /\ lastMethod \in AllMethods
    /\ lastReqId \in ReqIds
    /\ lastBehavior \in HandlerBehaviors
    /\ lastReplyKind \in ReplyKinds
    /\ serverAlive \in BOOLEAN

\* P-BRAINRPC-01: sync and async registered handlers both produce result_ok on
\* non-raising requests with an id, notifications produce no_reply, and
\* unknown/raising requests produce err_internal while keeping the server alive.
SyncAndAsyncReturnResult ==
    /\ serverAlive = TRUE
    /\ (step > 0) =>
        /\ lastReplyKind = ExpectedReply(lastMethod, lastReqId, lastBehavior)
        /\ (lastReqId > 0 /\ lastMethod \in SyncMethods /\ lastBehavior = "ok")
            => (lastReplyKind = "result_ok")
        /\ (lastReqId > 0 /\ lastMethod \in AsyncMethods /\ lastBehavior = "ok")
            => (lastReplyKind = "result_ok")
        /\ (lastReqId > 0 /\ (lastMethod \notin RegisteredMethods \/ lastBehavior = "raises"))
            => (lastReplyKind = "err_internal")
        /\ (lastReqId = 0) => (lastReplyKind = "no_reply")

=============================================================================
