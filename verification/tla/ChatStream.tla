----------------------------- MODULE ChatStream -----------------------------
(* A chat turn as the stream shows it (D-MIND-16 working messages, 2026-12-04).
   brain/src/noesis_brain/tools/runner.py      ToolRunner.run (on_event, should_stop)
   brain/src/noesis_brain/rpc/handler.py       BrainHandler.local_chat (ask_owner, Stop)
   brain/src/noesis_brain/http/local_chat.py   /local/chat/stream, /local/chat/stop
   The model answers each round with a final text or 1..MaxCalls tool calls (any of which may be
   ask_owner); the owner may press Stop at any moment; tools run one at a time.
   P-CHATCTL-04: no tool starts after Stop or after a question; every tool that starts ends before
   the reply; the reply comes once, then done, last; every turn ends (done) — on a Grid and off it.
   P-CHATCTL-08 (owner 2026-12-04): the turn runs where the Nous is (`place`): off a Grid, on a Grid
   whose catalog could not be read or offers nothing, or on a Grid with a catalog. Only the last
   offers Grid tools; elsewhere no tool call reaches a Grid, and only a turn with Grid tools adds to
   the Live State's list of acts in the Grid.
   P-CHATPLAN-01/02: a tool call may be plan_set (own_tools.plan_set), which shows the step list: a `plan`
   event stands only right after that call's tool_start, so none follows Stop or a question. *)
EXTENDS Integers, Sequences

CONSTANTS MaxRounds, MaxCalls

VARIABLES pc, rounds, pending, inTool, stopReq, asked, events, stopAt, askAt, place, gridCalls, logged

vars == <<pc, rounds, pending, inTool, stopReq, asked, events, stopAt, askAt, place, gridCalls, logged>>

Places == {"off", "noCatalog", "catalog"}
\* The kinds of tool a turn offers (handler.local_chat / Brain::chat_turn_with). A name the model makes
\* up ("unknown") is refused by the tool loop without running anything.
Offered(p) == IF p = "catalog" THEN {"own", "grid"} ELSE {"own"}
Kinds == {"own", "grid", "unknown"}

Events == {"say", "tool_start", "tool_end", "plan", "ask", "stopped", "reply", "done"}
Never == 1000

Init == /\ pc = "thinking" /\ rounds = 0 /\ pending = 0 /\ inTool = FALSE
        /\ stopReq = FALSE /\ asked = FALSE /\ events = <<>> /\ stopAt = Never /\ askAt = Never
        /\ place \in Places /\ gridCalls = 0 /\ logged = FALSE

Ending(e) == /\ pc' = "replied" /\ pending' = 0 /\ events' = events \o e

\* The model answers one round.
Think ==
    /\ pc = "thinking"
    /\ \/ /\ rounds = MaxRounds                              \* out of rounds: an empty reply
          /\ Ending(<<"reply">>)
          /\ UNCHANGED <<rounds, inTool, stopReq, asked, stopAt, askAt, place, gridCalls, logged>>
       \/ /\ rounds < MaxRounds
          /\ \/ /\ Ending(<<"reply">>)                       \* a final text
                /\ UNCHANGED <<rounds, inTool, stopReq, asked, stopAt, askAt, place, gridCalls, logged>>
             \/ \E n \in 1..MaxCalls, say \in BOOLEAN :     \* tool calls
                   IF stopReq
                   THEN /\ Ending(<<"stopped", "reply">>)    \* stopped while thinking: no tool starts
                        /\ UNCHANGED <<rounds, inTool, stopReq, asked, stopAt, askAt, place, gridCalls, logged>>
                   ELSE /\ pc' = "tools" /\ pending' = n /\ rounds' = rounds + 1
                        /\ events' = IF say THEN Append(events, "say") ELSE events
                        /\ UNCHANGED <<inTool, stopReq, asked, stopAt, askAt, place, gridCalls, logged>>

\* Before each tool starts, Stop is checked (runner.py: the check at the top of the tool loop).
StopBeforeTool ==
    /\ pc = "tools" /\ pending > 0 /\ ~inTool /\ stopReq
    /\ Ending(<<"stopped", "reply">>)
    /\ UNCHANGED <<rounds, inTool, stopReq, asked, stopAt, askAt, place, gridCalls, logged>>

StartTool ==
    /\ pc = "tools" /\ pending > 0 /\ ~inTool /\ ~stopReq
    /\ inTool' = TRUE
    /\ \E isAsk \in BOOLEAN, kind \in Kinds :
          /\ IF isAsk
             THEN /\ asked' = TRUE /\ askAt' = Len(events) + 1
                  /\ events' = events \o <<"tool_start", "ask">>
             ELSE /\ \/ events' = Append(events, "tool_start")
                     \/ events' = events \o <<"tool_start", "plan">>     \* plan_set took the list
                  /\ UNCHANGED <<asked, askAt>>
          \* A Grid tool reaches the Grid only if it was offered; any other call stays on the machine.
          /\ gridCalls' = IF ~isAsk /\ kind = "grid" /\ kind \in Offered(place) THEN gridCalls + 1 ELSE gridCalls
    /\ UNCHANGED <<pc, rounds, pending, stopReq, stopAt, place, logged>>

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
    /\ UNCHANGED <<rounds, stopReq, asked, stopAt, askAt, place, gridCalls, logged>>

\* The owner presses Stop (POST /local/chat/stop) while the turn runs.
Stop ==
    /\ pc \in {"thinking", "tools"} /\ ~stopReq
    /\ stopReq' = TRUE /\ stopAt' = Len(events)
    /\ UNCHANGED <<pc, rounds, pending, inTool, asked, events, askAt, place, gridCalls, logged>>

\* The turn's acts go to the Live State's Grid list only when the turn had Grid tools.
Done == /\ pc = "replied" /\ pc' = "done" /\ events' = Append(events, "done")
        /\ logged' = ("grid" \in Offered(place))
        /\ UNCHANGED <<rounds, pending, inTool, stopReq, asked, stopAt, askAt, place, gridCalls>>

Next == Think \/ StopBeforeTool \/ StartTool \/ EndTool \/ Stop \/ Done

Spec == Init /\ [][Next]_vars /\ WF_vars(Think \/ StopBeforeTool \/ StartTool \/ EndTool \/ Done)

Count(e, s) == Len(SelectSeq(s, LAMBDA x : x = e))

TypeOK == /\ pc \in {"thinking", "tools", "replied", "done"} /\ rounds \in 0..MaxRounds
          /\ place \in Places /\ gridCalls \in Nat /\ logged \in BOOLEAN
          /\ pending \in 0..MaxCalls /\ \A i \in 1..Len(events) : events[i] \in Events

\* No tool starts after Stop was pressed, nor after a question to the owner.
NoToolAfterStop == \A i \in 1..Len(events) : events[i] = "tool_start" => i <= stopAt
NoToolAfterAsk == \A i \in 1..Len(events) : events[i] = "tool_start" => i <= askAt
\* P-CHATPLAN-02: a step list is shown only from inside a tool call that started before any Stop seen.
PlanInsideTool == \A i \in 1..Len(events) : events[i] = "plan" => i > 1 /\ events[i - 1] = "tool_start"
\* Every tool that starts ends before the reply.
ToolsPaired == pc \in {"replied", "done"} => Count("tool_start", events) = Count("tool_end", events)
\* One reply, and done comes once, last.
OneReply == Count("reply", events) <= 1 /\ (pc = "done" => Count("reply", events) = 1)
DoneLast == \A i \in 1..Len(events) : events[i] = "done" => i = Len(events) /\ pc = "done"

\* P-CHATCTL-08: off a Grid, or without a usable catalog, nothing reaches a Grid and nothing is
\* added to the Live State's list of acts in the Grid.
NoGridCallOffGrid == place # "catalog" => gridCalls = 0
NoGridLogOffGrid == logged => place = "catalog"
\* Grid calls never outnumber the tools started.
GridCallsBounded == gridCalls <= Count("tool_start", events)

\* Every turn ends.
Ends == <>(pc = "done")
=============================================================================
