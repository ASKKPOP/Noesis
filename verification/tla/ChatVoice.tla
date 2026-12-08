----------------------------- MODULE ChatVoice -----------------------------
(* P-VOICE-04. Voice input in the chat (D-APP-14), 2026-12-07.
   apps/nous-mac/Sources/NousMac/ChatVoice.swift   ChatVoice.step
   The microphone button and the results that come back (the recorder failing, the Brain's transcript or
   its refusal) arrive in any order; a result names the recording it is for, and a result for an older
   recording may arrive late. The composer's draft may gain a transcript.
   P-VOICE-04: the phases cycle idle -> recording -> transcribing -> idle; the draft gains at most one
   transcript per recording, only for the current recording while it is being transcribed, never from a
   failure or a stale result; a press while transcribing changes nothing. *)
EXTENDS Integers, FiniteSets

CONSTANTS MaxRecordings

VARIABLES phase, current, next, appended, steps

vars == <<phase, current, next, appended, steps>>

Init == phase = "idle" /\ current = 0 /\ next = 1 /\ appended = {} /\ steps = 0

Press ==
    /\ \/ phase = "idle" /\ next <= MaxRecordings
          /\ phase' = "recording" /\ current' = next /\ next' = next + 1
       \/ phase = "recording"
          /\ phase' = "transcribing" /\ UNCHANGED <<current, next>>
       \/ phase = "transcribing"
          /\ UNCHANGED <<phase, current, next>>
    /\ UNCHANGED appended

\* The recorder could not record `id` (only the current recording's failure is taken).
RecordingFailed(id) ==
    /\ IF phase = "recording" /\ id = current THEN phase' = "idle" ELSE UNCHANGED phase
    /\ UNCHANGED <<current, next, appended>>

\* The Brain answered for recording `id`: words, nothing, or a refusal.
Transcribed(id, words) ==
    /\ IF phase = "transcribing" /\ id = current
         THEN /\ phase' = "idle"
              /\ appended' = IF words THEN appended \cup {id} ELSE appended
         ELSE UNCHANGED <<phase, appended>>
    /\ UNCHANGED <<current, next>>

Next ==
    /\ steps < 3 * MaxRecordings + 2 /\ steps' = steps + 1
    /\ \/ Press
       \/ \E id \in 0..MaxRecordings + 1 : RecordingFailed(id)
       \/ \E id \in 0..MaxRecordings + 1, words \in BOOLEAN : Transcribed(id, words)

Spec == Init /\ [][Next]_vars

TypeOK == phase \in {"idle", "recording", "transcribing"} /\ current \in 0..MaxRecordings /\ next \in 1..MaxRecordings + 1
\* Only recordings that were started gain a transcript, each at most once (a set holds each once).
OnlyStarted == appended \subseteq 1..(next - 1)
\* A recording being recorded has not been transcribed yet; while idle the current one is the last started.
NotYet == phase = "recording" => current \notin appended
Latest == phase # "idle" => current = next - 1
=============================================================================
