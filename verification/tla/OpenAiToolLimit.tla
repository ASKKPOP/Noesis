--------------------------- MODULE OpenAiToolLimit ---------------------------
EXTENDS Naturals

Sizes == {0, 1, 127, 128, 129, 168, 254}
Positions == {0, 1, 126, 127, 128, 129, 167, 253, 254}
Limit == 128
Budget(n) == IF n <= Limit THEN n ELSE Limit

VARIABLES size, sent, calling, accepted, phase
vars == <<size, sent, calling, accepted, phase>>

Init == /\ size = 0 /\ sent = 0 /\ calling = 0 /\ accepted = FALSE /\ phase = "idle"

Send(n) ==
    /\ phase # "waiting"
    /\ size' = n /\ sent' = Budget(n) /\ phase' = "waiting"
    /\ accepted' = FALSE /\ calling' = 0

Reply(index) ==
    /\ phase = "waiting"
    /\ calling' = index /\ accepted' = (index < sent) /\ phase' = "answered"
    /\ UNCHANGED <<size, sent>>

Next == (\E n \in Sizes : Send(n)) \/ (\E index \in Positions : Reply(index))
Spec == Init /\ [][Next]_vars

\* P-NOUSCLOUD-06
PrefixLimit == /\ sent <= Limit /\ sent <= size /\ (size <= Limit => size = sent)
\* P-NOUSCLOUD-06
ReplyWasOffered == phase = "answered" => accepted = (calling < Budget(size))
=============================================================================
