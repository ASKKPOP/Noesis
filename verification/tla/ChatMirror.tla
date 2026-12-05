----------------------------- MODULE ChatMirror -----------------------------
(* P-CHATMIRROR-01.
   The Grid's audit log gets the digests of the Grid calls a chat turn sent (D-MIND-16), 2026-12-05.
   brain/src/noesis_brain/rpc/handler.py     local_chat, _mirror_tool_use
   brain-rs/server/src/brain.rs              chat_turn_with
   A turn makes up to MaxCalls calls. A call either sends a request to a Grid tool, or does not (an own
   tool, an unknown name, a Grid tool lacking a path parameter, or no Grid). The model may fail after
   any call. The post is made once, after the turn ends either way, and may fail. A call is its number
   in the turn. *)
EXTENDS Integers, Sequences

CONSTANTS MaxCalls

VARIABLES made, sends, collected, phase, turn, posts, logged

vars == <<made, sends, collected, phase, turn, posts, logged>>

Init ==
    /\ made = 0 /\ sends = {} /\ collected = <<>> /\ phase = "calling" /\ turn = "none"
    /\ posts = 0 /\ logged = <<>>

Call ==
    /\ phase = "calling" /\ made < MaxCalls /\ made' = made + 1
    /\ \E toGrid \in BOOLEAN :
          IF toGrid THEN sends' = sends \cup {made + 1} /\ collected' = Append(collected, made + 1)
          ELSE sends' = sends /\ collected' = collected
    /\ UNCHANGED <<phase, turn, posts, logged>>

Finish ==
    /\ phase = "calling" /\ phase' = "ending" /\ turn' \in {"replied", "failed"}
    /\ UNCHANGED <<made, sends, collected, posts, logged>>

Post ==
    /\ phase = "ending" /\ phase' = "done"
    /\ IF collected = <<>> THEN posts' = posts /\ logged' = logged
       ELSE /\ posts' = posts + 1
            /\ \E arrives \in BOOLEAN : logged' = IF arrives THEN collected ELSE <<>>
    /\ UNCHANGED <<made, sends, collected, turn>>

Next == Call \/ Finish \/ Post
Spec == Init /\ [][Next]_vars /\ WF_vars(Next)

Numbers(s) == {s[i] : i \in 1..Len(s)}
InOrder(s) == \A i, j \in 1..Len(s) : i < j => s[i] < s[j]

\* P-CHATMIRROR-01
CollectsExactlyWhatWasSent == Numbers(collected) = sends /\ InOrder(collected)
NeverMoreThanWasSent == Numbers(logged) \subseteq sends
PostedOnceIfAnythingWasSent == phase = "done" => posts = (IF sends = {} THEN 0 ELSE 1)
LoggedIsAllOrNothing == logged = <<>> \/ logged = collected
NothingPostedDuringTheTurn == phase # "done" => posts = 0
TurnOutcomeUntouched == [][phase = "ending" => turn' = turn]_vars
TurnEnds == <>(phase = "done")
=============================================================================
