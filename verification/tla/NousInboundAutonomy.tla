--------------------------- MODULE NousInboundAutonomy ---------------------------
EXTENDS Naturals

CONSTANT MaxRevision
VARIABLES policy, captured, kind, step, event, recorded
vars == <<policy, captured, kind, step, event, recorded>>

Kinds == {"portal", "peer", "lore"}
Steps == {"idle", "listing", "listed", "infer", "replyReady", "ackFlight", "claimRecorded", "done"}
Protected == {"list", "model", "claim", "reply", "lore"}
Policies == [automatic : BOOLEAN, paused : BOOLEAN, revision : 0..MaxRevision]

Allowed == policy.automatic /\ ~policy.paused /\ captured = policy.revision

Init ==
    /\ policy \in Policies
    /\ captured = policy.revision
    /\ kind \in Kinds
    /\ step = "idle"
    /\ event = "initial"
    /\ recorded = FALSE

PolicyChange(automatic, paused) ==
    /\ policy.revision < MaxRevision
    /\ policy' = [automatic |-> automatic, paused |-> paused, revision |-> policy.revision + 1]
    /\ event' = "policy"
    /\ UNCHANGED <<captured, kind, step, recorded>>

BeginList ==
    /\ step = "idle" /\ policy.automatic /\ ~policy.paused
    /\ captured' = policy.revision
    /\ step' = "listing" /\ event' = "list"
    /\ UNCHANGED <<policy, kind, recorded>>

ListReturned ==
    /\ step = "listing"
    /\ step' = "listed" /\ event' = "listed"
    /\ UNCHANGED <<policy, captured, kind, recorded>>

BeginModel ==
    /\ kind = "portal" /\ step = "listed" /\ Allowed
    /\ step' = "infer" /\ event' = "model"
    /\ UNCHANGED <<policy, captured, kind, recorded>>

ModelReturned ==
    /\ step = "infer"
    /\ step' = "replyReady" /\ event' = "generated"
    /\ UNCHANGED <<policy, captured, kind, recorded>>

PostReply ==
    /\ step = "replyReady" /\ Allowed
    /\ step' = "done" /\ event' = "reply"
    /\ UNCHANGED <<policy, captured, kind, recorded>>

BeginClaim ==
    /\ kind # "portal" /\ step = "listed" /\ Allowed
    /\ step' = "ackFlight" /\ event' = "claim"
    /\ UNCHANGED <<policy, captured, kind, recorded>>

\* Receiver acceptance already in flight may be recorded locally after a policy change.
ClaimAccepted ==
    /\ step = "ackFlight"
    /\ step' = "claimRecorded" /\ event' = "record"
    /\ recorded' = TRUE
    /\ UNCHANGED <<policy, captured, kind>>

PostLore ==
    /\ kind = "lore" /\ step = "claimRecorded" /\ Allowed
    /\ step' = "done" /\ event' = "lore"
    /\ UNCHANGED <<policy, captured, kind, recorded>>

\* Unavailable/stale work can end without emitting a new protected request.
Close ==
    /\ \/ step = "done"
       \/ step = "idle" /\ (~policy.automatic \/ policy.paused)
       \/ step = "claimRecorded" /\ kind = "peer"
       \/ step \in {"listed", "replyReady", "claimRecorded"} /\ ~Allowed
    /\ step' = "done" /\ event' = "close"
    /\ UNCHANGED <<policy, captured, kind, recorded>>

Next == BeginList \/ ListReturned \/ BeginModel \/ ModelReturned \/ PostReply \/
        BeginClaim \/ ClaimAccepted \/ PostLore \/ Close \/
        (\E automatic, paused \in BOOLEAN : PolicyChange(automatic, paused))
Spec == Init /\ [][Next]_vars

TypeOK == policy \in Policies /\ captured \in 0..MaxRevision /\ kind \in Kinds /\
          step \in Steps /\ recorded \in BOOLEAN

\* P-NAUTO-11
NoStaleOrPausedDispatch == event \in Protected => Allowed
MatchingAcknowledgementRecorded == event = "record" => recorded
LoreFollowsReceiverClaim == event = "lore" => recorded
=============================================================================
