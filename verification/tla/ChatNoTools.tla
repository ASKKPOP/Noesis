---------------------------- MODULE ChatNoTools ----------------------------
(* P-CHATNOTOOL-01.
   A chat turn with a model that cannot use tools (D-MIND-16), 2026-12-05.
   brain/src/noesis_brain/rpc/handler.py   local_chat (NO_TOOLS)
   brain-rs/server/src/brain.rs            chat_turn_with, chat_without_tools
   The model either says it has no tools, or is found out by its server refusing the tool request.
   A refusal after a tool ran (a second model in the chain) is an error: the note would be false. *)
EXTENDS Integers

CONSTANTS MaxCalls

VARIABLES supports, phase, ran, plain, outcome, refused, failed

vars == <<supports, phase, ran, plain, outcome, refused, failed>>

Init ==
    /\ supports \in BOOLEAN /\ phase = "start" /\ ran = 0 /\ plain = 0 /\ outcome = "none"
    /\ refused = FALSE /\ failed = FALSE

Start ==
    /\ phase = "start" /\ phase' = IF supports THEN "loop" ELSE "plain"
    /\ UNCHANGED <<supports, ran, plain, outcome, refused, failed>>

Call ==
    /\ phase = "loop" /\ ran < MaxCalls /\ ran' = ran + 1
    /\ UNCHANGED <<supports, phase, plain, outcome, refused, failed>>

Text ==
    /\ phase = "loop" /\ outcome' = "answer" /\ phase' = "done"
    /\ UNCHANGED <<supports, ran, plain, refused, failed>>

Refuse ==
    /\ phase = "loop" /\ refused' = TRUE
    /\ IF ran = 0 THEN phase' = "plain" /\ outcome' = outcome ELSE phase' = "done" /\ outcome' = "error"
    /\ UNCHANGED <<supports, ran, plain, failed>>

Fail ==
    /\ phase = "loop" /\ failed' = TRUE /\ outcome' = "error" /\ phase' = "done"
    /\ UNCHANGED <<supports, ran, plain, refused>>

Plain ==
    /\ phase = "plain" /\ plain' = plain + 1 /\ outcome' = "noted" /\ phase' = "done"
    /\ UNCHANGED <<supports, ran, refused, failed>>

Next == Start \/ Call \/ Text \/ Refuse \/ Fail \/ Plain
Spec == Init /\ [][Next]_vars /\ WF_vars(Start) /\ WF_vars(Plain) /\ WF_vars(Text)

\* P-CHATNOTOOL-01
NoteMeansNothingRan == outcome = "noted" => ran = 0
NoteOnlyWithoutTools == outcome = "noted" => (~supports \/ refused)
ModelWithoutToolsIsNoted == (phase = "done" /\ (~supports \/ (refused /\ ran = 0))) => outcome = "noted"
OnePlainCallOnlyWhenNoted == (plain > 0 => (plain = 1 /\ outcome = "noted")) /\ (outcome = "noted" => plain = 1)
FailureIsNeverNoted == failed => outcome = "error"
TurnEnds == <>(phase = "done")
=============================================================================
