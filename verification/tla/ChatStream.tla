----------------------------- MODULE ChatStream -----------------------------
(* A chat turn as the stream shows it (D-MIND-16 working messages, 2026-12-04).
   brain/src/noesis_brain/tools/runner.py      ToolRunner.run (on_event, should_stop)
   brain/src/noesis_brain/rpc/handler.py       BrainHandler.local_chat (ask_owner, Stop)
   brain/src/noesis_brain/http/local_chat.py   /local/chat/stream, /local/chat/stop
   The model answers each round with a final text or 1..MaxCalls tool calls (any of which may be
   ask_owner); the owner may press Stop at any moment; tools run one at a time.
   P-CHATCTL-04: no tool starts after Stop or after a question; every tool that starts ends before
   the reply; the reply comes once, then done, last; every turn ends (done). *)
EXTENDS Integers, Sequences

CONSTANTS MaxRounds, MaxCalls

VARIABLES pc, rounds, pending, inTool, stopReq, asked, events, stopAt, askAt

vars == <<pc, rounds, pending, inTool, stopReq, asked, events, stopAt, askAt>>

Events == {"say", "tool_start", "tool_end", "ask", "stopped", "reply", "done"}
Never == 1000

Init == /\ pc = "thinking" /\ rounds = 0 /\ pending = 0 /\ inTool = FALSE
        /\ stopReq = FALSE /\ asked = FALSE /\ events = <<>> /\ stopAt = Never /\ askAt = Never

Ending(e) == /\ pc' = "replied" /\ pending' = 0 /\ events' = events \o e

\* The model answers one round.
Think ==
    /\ pc = "thinking"
    /\ \/ /\ rounds = MaxRounds                              \* out of rounds: an empty reply
          /\ Ending(<<"reply">>)
          /\ UNCHANGED <<rounds, inTool, stopReq, asked, stopAt, askAt>>
       \/ /\ rounds < MaxRounds
          /\ \/ /\ Ending(<<"reply">>)                       \* a final text
                /\ UNCHANGED <<rounds, inTool, stopReq, asked, stopAt, askAt>>
             \/ \E n \in 1..MaxCalls, say \in BOOLEAN :     \* tool calls
                   IF stopReq
                   THEN /\ Ending(<<"stopped", "reply">>)    \* stopped while thinking: no tool starts
                        /\ UNCHANGED <<rounds, inTool, stopReq, asked, stopAt, askAt>>
                   ELSE /\ pc' = "tools" /\ pending' = n /\ rounds' = rounds + 1
                        /\ events' = IF say THEN Append(events, "say") ELSE events
                        /\ UNCHANGED <<inTool, stopReq, asked, stopAt, askAt>>

\* Before each tool starts, Stop is checked (runner.py: the check at the top of the tool loop).
StopBeforeTool ==
    /\ pc = "tools" /\ pending > 0 /\ ~inTool /\ stopReq
    /\ Ending(<<"stopped", "reply">>)
    /\ UNCHANGED <<rounds, inTool, stopReq, asked, stopAt, askAt>>

StartTool ==
    /\ pc = "tools" /\ pending > 0 /\ ~inTool /\ ~stopReq
    /\ inTool' = TRUE
    /\ \E isAsk \in BOOLEAN :
          IF isAsk
          THEN /\ asked' = TRUE /\ askAt' = Len(events) + 1
               /\ events' = events \o <<"tool_start", "ask">>
          ELSE /\ events' = Append(events, "tool_start") /\ UNCHANGED <<asked, askAt>>
    /\ UNCHANGED <<pc, rounds, pending, stopReq, stopAt>>

\* A tool ends; then Stop or a question ends the turn, else the next tool or the model.
EndTool ==
    /\ inTool
    /\ inTool' = FALSE
    /\ LET ev == Append(events, "tool_end") IN
       IF asked
       THEN /\ pc' = "replied" /\ pending' = 0 /\ events' = ev \o <<"reply">>
       ELSE IF stopReq
       THEN /\ pc' = "replied" /\ pending' = 0 /\ events' = ev \o <<"stopped", "reply">>
       ELSE /\ pending' = pending - 1
            /\ pc' = IF pending = 1 THEN "thinking" ELSE "tools"
            /\ events' = ev
    /\ UNCHANGED <<rounds, stopReq, asked, stopAt, askAt>>

\* The owner presses Stop (POST /local/chat/stop) while the turn runs.
Stop ==
    /\ pc \in {"thinking", "tools"} /\ ~stopReq
    /\ stopReq' = TRUE /\ stopAt' = Len(events)
    /\ UNCHANGED <<pc, rounds, pending, inTool, asked, events, askAt>>

Done == /\ pc = "replied" /\ pc' = "done" /\ events' = Append(events, "done")
        /\ UNCHANGED <<rounds, pending, inTool, stopReq, asked, stopAt, askAt>>

Next == Think \/ StopBeforeTool \/ StartTool \/ EndTool \/ Stop \/ Done

Spec == Init /\ [][Next]_vars /\ WF_vars(Think \/ StopBeforeTool \/ StartTool \/ EndTool \/ Done)

Count(e, s) == Len(SelectSeq(s, LAMBDA x : x = e))

TypeOK == /\ pc \in {"thinking", "tools", "replied", "done"} /\ rounds \in 0..MaxRounds
          /\ pending \in 0..MaxCalls /\ \A i \in 1..Len(events) : events[i] \in Events

\* No tool starts after Stop was pressed, nor after a question to the owner.
NoToolAfterStop == \A i \in 1..Len(events) : events[i] = "tool_start" => i <= stopAt
NoToolAfterAsk == \A i \in 1..Len(events) : events[i] = "tool_start" => i <= askAt
\* Every tool that starts ends before the reply.
ToolsPaired == pc \in {"replied", "done"} => Count("tool_start", events) = Count("tool_end", events)
\* One reply, and done comes once, last.
OneReply == Count("reply", events) <= 1 /\ (pc = "done" => Count("reply", events) = 1)
DoneLast == \A i \in 1..Len(events) : events[i] = "done" => i = Len(events) /\ pc = "done"

\* Every turn ends.
Ends == <>(pc = "done")
=============================================================================
