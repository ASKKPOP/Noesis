---------------------------- MODULE CompactLoop ----------------------------
(* Compaction wired into the running Brain's tool loop (2026-12-07, D-MIND-15).
   docs/superpowers/specs/2026-12-02-nous-compaction-design.md § Wiring
   brain-rs/server/src/tool_loop.rs (run_tools_with), brain-rs/server/src/compact.rs (turns_of, compact_messages)

   The loop: before each model turn the messages are compacted (when the window is on and it is due); the model
   answers with tool calls or text; the calls run and their results go back as one message. The task message is
   pinned first. A model numbers the calls of each reply from 1 again (Ollama's call_1, call_2 ...), so a call
   id alone does not say which call a result answers: the code pairs the k-th use of an id with the k-th result
   of that id (`turns_of`). Each message is <<kind, turn, ids>>; `turn` is ground truth the code never sees.

   P-COMPACT-08 the task stays first, at most one summary, right after it; no result is kept without the call it
   answers; every call is answered when the model is asked; off, nothing is compacted.
   P-COMPACT-04 compaction never blocks the loop: it always ends. *)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS MaxTurns, MaxCalls

Ids == 1..MaxCalls

VARIABLES conv, phase, t, on

vars == <<conv, phase, t, on>>

Task == <<"task", 0, {}>>

Init == conv = <<Task>> /\ phase = "compact" /\ t = 1 /\ on \in BOOLEAN

\* How many messages of `kind` in s[1..j] hold id x: the occurrence number `turns_of` gives the x of s[j].
Occ(s, j, kind, x) == Cardinality({m \in 1..j : s[m][1] = kind /\ x \in s[m][3]})

Holding(s, kind) == {p \in Ids \X (1..Len(s)) : s[p[2]][1] = kind /\ p[1] \in s[p[2]][3]}
UsesQ(s) == {<<p[1], Occ(s, p[2], "asst", p[1])>> : p \in Holding(s, "asst")}
ResultsQ(s) == {<<p[1], Occ(s, p[2], "res", p[1])>> : p \in Holding(s, "res")}

\* safe_cut over the qualified ids of the compactable part (everything after the task): every call opened
\* before i is answered before i.
Safe(s, i) == UsesQ(SubSeq(s, 2, i - 1)) \subseteq ResultsQ(SubSeq(s, 2, i - 1))

\* compact_messages: the task kept, the older part (2..i-1) becomes one "sum" message, the newest (i..) kept
\* whole, at least 2 of them. Summary or drop marker: the same shape (P-COMPACT-04).
CompactMessages ==
    /\ phase = "compact"
    /\ \/ /\ on
          /\ \E i \in 3..(Len(conv) - 1) :
                /\ Safe(conv, i)
                /\ conv' = <<Task, <<"sum", 0, {}>>>> \o SubSeq(conv, i, Len(conv))
       \/ UNCHANGED conv   \* not due, no safe cut, or the window is off
    /\ phase' = "model"
    /\ UNCHANGED <<t, on>>

\* generate_with_tools: tool calls (ids numbered from 1 again), or text, which ends the loop.
ModelTurn ==
    /\ phase = "model" /\ t <= MaxTurns
    /\ \/ \E ids \in (SUBSET Ids) \ {{}} : conv' = Append(conv, <<"asst", t, ids>>) /\ phase' = "tools"
       \/ UNCHANGED conv /\ phase' = "done"
    /\ UNCHANGED <<t, on>>

\* Every call runs (or is blocked, or fails) and gets its result, in one message.
RunTools ==
    /\ phase = "tools"
    /\ conv' = Append(conv, <<"res", t, conv[Len(conv)][3]>>)
    /\ t' = t + 1 /\ phase' = "compact"
    /\ UNCHANGED on

\* After max_iterations model turns the loop ends, truncated.
Truncate == phase = "model" /\ t > MaxTurns /\ phase' = "done" /\ UNCHANGED <<conv, t, on>>

Next == CompactMessages \/ ModelTurn \/ RunTools \/ Truncate

Spec == Init /\ [][Next]_vars /\ WF_vars(Next)

TypeOK ==
    /\ phase \in {"compact", "model", "tools", "done"}
    /\ t \in 1..(MaxTurns + 1)
    /\ on \in BOOLEAN
    /\ \A j \in 1..Len(conv) : conv[j][1] \in {"task", "sum", "asst", "res"} /\ conv[j][3] \subseteq Ids

\* P-COMPACT-08: the task is always first; a summary only right after it, at most one, and only with the window on
TaskFirst == conv[1] = Task
OneSummary == \A j \in 1..Len(conv) : conv[j][1] = "sum" => j = 2 /\ on
\* P-COMPACT-08: every result kept has its own call (same turn) kept before it
NoOrphanResult == \A j \in 1..Len(conv) : conv[j][1] = "res" =>
    \E k \in 1..(j - 1) : conv[k][1] = "asst" /\ conv[k][2] = conv[j][2] /\ conv[k][3] = conv[j][3]
\* P-COMPACT-08: when the model is asked, every call it made has its answer
AnsweredWhenAsked == phase = "model" =>
    \A j \in 1..Len(conv) : conv[j][1] = "asst" => \E k \in (j + 1)..Len(conv) : conv[k][1] = "res" /\ conv[k][2] = conv[j][2]
\* P-COMPACT-02 kept two: after a compaction at least the task, the summary and two messages
KeptTwo == (Len(conv) >= 2 /\ conv[2][1] = "sum") => Len(conv) >= 4

\* P-COMPACT-04: the loop always ends
Ends == <>(phase = "done")
=============================================================================
