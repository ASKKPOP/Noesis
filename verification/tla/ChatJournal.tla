---------------------------- MODULE ChatJournal ----------------------------
(* The chat tool-call journal (chat-journal.jsonl), 2026-12-04.
   brain/src/noesis_brain/tools/runner.py    ToolRunner.run (on_call)
   brain/src/noesis_brain/tools/journal.py   chat_journal
   brain-rs/server/src/{tool_loop,journal}.rs
   The model answers each round with a final text or 1..MaxCalls tool calls, or fails; tools run one
   at a time; after each tool its line is written, and the write may fail.
   P-CHATJRNL-01: when a tool starts, every tool that ran before it has had its line written (or the
   write has failed); the file holds the tools that ran, in order, less the failed writes.
   P-CHATJRNL-02: a turn in which no tool ran writes nothing.
   P-CHATJRNL-03: a failed write does not stop the turn: every turn still ends. *)
EXTENDS Integers, Sequences

CONSTANTS MaxRounds, MaxCalls

VARIABLES pc, rounds, pending, ran, file, lost, order

vars == <<pc, rounds, pending, ran, file, lost, order>>

\* Tools are numbered by the order they run in; `ran` counts them.
Init == pc = "thinking" /\ rounds = 0 /\ pending = 0 /\ ran = 0 /\ file = <<>> /\ lost = {} /\ order = TRUE

\* The model answers: a final text or a failure ends the turn; or it asks for 1..MaxCalls tools.
Think ==
    /\ pc = "thinking"
    /\ \/ pc' = "done" /\ UNCHANGED <<rounds, pending, ran, file, lost, order>>
       \/ /\ rounds < MaxRounds
          /\ \E n \in 1..MaxCalls : pc' = "tools" /\ pending' = n
          /\ rounds' = rounds + 1 /\ UNCHANGED <<ran, file, lost, order>>

\* A tool starts. `order` stays true only if no earlier tool is still without its write.
StartTool ==
    /\ pc = "tools" /\ pending > 0
    /\ order' = (order /\ \A i \in 1..ran : i \in lost \/ \E j \in 1..Len(file) : file[j] = i)
    /\ pc' = "running" /\ UNCHANGED <<rounds, pending, ran, file, lost>>

\* The tool ends (it ran, failed or was blocked).
EndTool == /\ pc = "running" /\ pc' = "writing" /\ ran' = ran + 1
           /\ UNCHANGED <<rounds, pending, file, lost, order>>

\* Its line is written, or the write fails; either way the turn goes on (or Stop ends it).
Write ==
    /\ pc = "writing"
    /\ \/ file' = Append(file, ran) /\ UNCHANGED lost
       \/ lost' = lost \cup {ran} /\ UNCHANGED file
    /\ pending' = pending - 1
    /\ \/ pc' = IF pending = 1 THEN "thinking" ELSE "tools"
       \/ pc' = "done"                          \* Stop, or a question to the owner
    /\ UNCHANGED <<rounds, ran, order>>

Next == Think \/ StartTool \/ EndTool \/ Write

Spec == Init /\ [][Next]_vars /\ WF_vars(Next)

TypeOK == /\ pc \in {"thinking", "tools", "running", "writing", "done"} /\ rounds \in 0..MaxRounds
          /\ pending \in 0..MaxCalls /\ ran \in Nat /\ lost \subseteq 1..ran

WrittenBeforeNext == order
\* Every tool that ran and is past its write is in the file or lost; never both, never twice.
Settled == IF pc \in {"running", "tools", "thinking", "done"}
           THEN \A i \in 1..ran : (i \in lost) # (\E j \in 1..Len(file) : file[j] = i)
           ELSE TRUE
InOrder == \A i, j \in 1..Len(file) : i < j => file[i] < file[j]
NothingUnlessRan == ran = 0 => file = <<>>
OnlyRan == \A j \in 1..Len(file) : file[j] \in 1..ran

\* Every turn ends, whatever the writes do.
Ends == <>(pc = "done")
=============================================================================
