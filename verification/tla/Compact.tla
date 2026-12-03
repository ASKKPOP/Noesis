------------------------------ MODULE Compact ------------------------------
(* Compaction of long context (2026-12-02, D-MIND-15). docs/superpowers/specs/2026-12-02-nous-compaction-design.md
   brain-rs/src/compact.rs (due, cut, safe_cut, apply), brain-rs/server/src/compact.rs (asking the model)

   A conversation grows: plain turns, tool calls opened, tool calls answered. When it is long it is compacted —
   again and again. Each turn is <<kind, call>>; "S" is the summary/drop turn.

   P-COMPACT-02 the kept turns are the newest, whole, at least 2; P-COMPACT-03 no tool result is ever kept without
   the call it answers; P-COMPACT-04 compaction always succeeds (with or without a summary). *)
EXTENDS Naturals, Sequences

CONSTANTS MaxLen, MaxCalls, Trigger

VARIABLES conv, next, opened, compactions

vars == <<conv, next, opened, compactions>>

Init == conv = <<>> /\ next = 1 /\ opened = {} /\ compactions = 0

Plain == Len(conv) < MaxLen /\ conv' = Append(conv, <<"plain", 0>>) /\ UNCHANGED <<next, opened, compactions>>

Open == Len(conv) < MaxLen /\ next <= MaxCalls /\ conv' = Append(conv, <<"use", next>>)
    /\ opened' = opened \cup {next} /\ next' = next + 1 /\ UNCHANGED compactions

Answer(c) == Len(conv) < MaxLen /\ c \in opened /\ conv' = Append(conv, <<"result", c>>)
    /\ opened' = opened \ {c} /\ UNCHANGED <<next, compactions>>

Uses(s) == {s[k][2] : k \in {j \in 1..Len(s) : s[j][1] = "use"}}
Results(s) == {s[k][2] : k \in {j \in 1..Len(s) : s[j][1] = "result"}}

\* safe_cut: every call opened before i is answered before i.
Safe(i) == Uses(SubSeq(conv, 1, i - 1)) \subseteq Results(SubSeq(conv, 1, i - 1))

\* compact: any safe cut that keeps at least 2 turns and leaves something older; with or without a summary the
\* older part becomes one turn "S".
Compact == Len(conv) >= Trigger /\ \E i \in 2..(Len(conv) - 1) :
    /\ Safe(i)
    /\ conv' = <<<<"S", 0>>>> \o SubSeq(conv, i, Len(conv))
    /\ compactions' = compactions + 1
    /\ UNCHANGED <<next, opened>>

Next == Plain \/ Open \/ (\E c \in 1..MaxCalls : Answer(c)) \/ Compact

Spec == Init /\ [][Next]_vars

Bounded == compactions <= 3

\* P-COMPACT-03: every result kept has its call kept (before it)
NoOrphanResult == \A j \in 1..Len(conv) : conv[j][1] = "result" =>
    \E k \in 1..(j - 1) : conv[k] = <<"use", conv[j][2]>>
\* P-COMPACT-02: after a compaction the summary turn is first and at least 2 kept turns follow it
KeptTwo == (Len(conv) > 0 /\ conv[1][1] = "S") => Len(conv) >= 3
=============================================================================
