---------------------------- MODULE ChatSetting ----------------------------
(* P-CHATSET-01..02.
   A setting changed from chat (my_settings_set, D-MIND-16), 2026-12-04.
   brain/src/noesis_brain/rpc/handler.py   local_chat (_pending_setting)
   brain-rs/server/src/brain.rs            chat_turn_with (pending_setting)
   apps/nous-mac/Sources/NousMac/ChatActions.swift   ChatSetting.apply
   Chat turns follow each other; each is a stream or not, and its message is the confirming words or
   something else. A turn the model answers may ask about one change.
   P-CHATSET-01: a change is shown only on a streamed turn that says the confirming words right after
   the turn that asked about it, and one question shows at most one.
   P-CHATSET-02: the app changes only to a value it can run (here: Values \cap Runnable). *)
EXTENDS Integers, Sequences

CONSTANTS Values, Runnable, MaxTurns

VARIABLES turn, pending, askedAt, shown, applied

vars == <<turn, pending, askedAt, shown, applied>>
None == "none"

Init == turn = 0 /\ pending = None /\ askedAt = 0 /\ shown = <<>> /\ applied = {}

\* The message is the confirming words, on a stream, with something pending: it is shown, no model runs.
Confirm ==
    /\ pending # None
    /\ shown' = Append(shown, [value |-> pending, at |-> turn + 1, asked |-> askedAt])
    /\ applied' = IF pending \in Runnable THEN applied \cup {pending} ELSE applied
    /\ pending' = None /\ UNCHANGED askedAt

\* Any other turn: what was pending is dropped; a streamed turn's model may ask about a new change.
Other(streamed) ==
    /\ \/ pending' = None /\ UNCHANGED askedAt
       \/ /\ streamed
          /\ \E v \in Values : pending' = v
          /\ askedAt' = turn + 1
    /\ UNCHANGED <<shown, applied>>

Turn ==
    /\ turn < MaxTurns /\ turn' = turn + 1
    /\ \E streamed \in BOOLEAN, yes \in BOOLEAN :
          IF streamed /\ yes /\ pending # None THEN Confirm ELSE Other(streamed)

Next == Turn
Spec == Init /\ [][Next]_vars

TypeOK == turn \in 0..MaxTurns /\ pending \in Values \cup {None}
\* P-CHATSET-01
OnlyRightAfterAsking == \A i \in 1..Len(shown) : shown[i].at = shown[i].asked + 1
OncePerQuestion == \A i, j \in 1..Len(shown) : i # j => shown[i].asked # shown[j].asked
\* P-CHATSET-02
OnlyRunnable == applied \subseteq Runnable
=============================================================================
