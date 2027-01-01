------------------------------ MODULE Stage0Gate ------------------------------
\* The Stage 0 gate (grid/src/api/brain-catalog/stage0-gate.ts) over every path a
\* request can take: its own route, the action wire, the offline queue replayed
\* later, and an action the Grid polls from a Brain. A Brain may hold an old menu.
EXTENDS Naturals, Sequences
CONSTANT MaxActs
Kinds == {"allowed", "independent", "blocked"}
Callers == {"nous", "person"}

VARIABLES menu, fresh, batch, queue, effects, stored, asked, passed,
          gated, sent  \* gated: this Brain has the gate too; sent: a blocked act left it
vars == <<menu, fresh, batch, queue, effects, stored, asked, passed, gated, sent>>

Denies(c, k) == c = "nous" /\ k = "blocked"
Keep(s) == SelectSeq(s, LAMBDA k : ~Denies("nous", k))
Leaves(s) == IF gated THEN Keep(s) ELSE s  \* what the Brain lets out
Has(s) == \E i \in 1..Len(s) : s[i] = "blocked"
As(c, s) == [i \in 1..Len(s) |-> <<c, s[i]>>]
CountOk(s) == Len(SelectSeq(s, LAMBDA k : k # "blocked"))

Init == /\ menu \in SUBSET Kinds /\ fresh = FALSE
        /\ batch = <<>> /\ queue \in {<<>>, <<"blocked">>} /\ effects = <<>> /\ stored = <<>>
        /\ asked = 0 /\ passed = 0 /\ gated \in BOOLEAN /\ sent = FALSE
        \* a gated Brain may still hold a queue from before it had the gate
\* asked counts every request; passed counts those the gate must let through.
Ask(c, k) == /\ asked < MaxActs /\ asked' = asked + 1
             /\ passed' = passed + (IF c = "nous" /\ k = "blocked" THEN 0 ELSE 1)

ReadCatalog == /\ menu' = {k \in Kinds : k # "blocked"} /\ fresh' = TRUE
               /\ UNCHANGED <<batch, queue, effects, stored, asked, passed, gated, sent>>
Route(c, k) == /\ Ask(c, k) /\ (c = "nous" => k \in menu)
               /\ effects' = (IF Denies(c, k) THEN effects ELSE Append(effects, <<c, k>>))
               /\ sent' = (sent \/ (c = "nous" /\ k = "blocked" /\ ~gated))
               /\ UNCHANGED <<menu, fresh, batch, queue, stored, gated>>
Collect(k) == /\ Ask("nous", k) /\ k \in menu /\ batch' = Append(batch, k)
              /\ UNCHANGED <<menu, fresh, queue, effects, stored, gated, sent>>
PostLive == /\ batch # <<>> /\ effects' = effects \o As("nous", Keep(Leaves(batch))) /\ batch' = <<>>
            /\ sent' = (sent \/ Has(Leaves(batch)))
            /\ UNCHANGED <<menu, fresh, queue, stored, asked, passed, gated>>
PostOffline == /\ batch # <<>> /\ queue' = queue \o Leaves(batch) /\ batch' = <<>>
               /\ UNCHANGED <<menu, fresh, effects, stored, asked, passed, gated, sent>>
Replay == /\ queue # <<>> /\ queue' = <<>>
          /\ effects' = effects \o As("nous", Keep(Leaves(queue))) /\ stored' = stored \o Keep(Leaves(queue))
          /\ sent' = (sent \/ Has(Leaves(queue)))
          /\ UNCHANGED <<menu, fresh, batch, asked, passed, gated>>
Poll(k) == /\ Ask("nous", k)
           /\ effects' = (IF Denies("nous", k) THEN effects ELSE Append(effects, <<"nous", k>>))
           /\ sent' = (sent \/ (k = "blocked" /\ ~gated))
           /\ UNCHANGED <<menu, fresh, batch, queue, stored, gated>>
Next == \/ ReadCatalog \/ PostLive \/ PostOffline \/ Replay
        \/ \E k \in Kinds : Collect(k) \/ Poll(k) \/ \E c \in Callers : Route(c, k)
Spec == Init /\ [][Next]_vars /\ WF_vars(Replay)

TypeOK == /\ menu \subseteq Kinds /\ fresh \in BOOLEAN /\ gated \in BOOLEAN /\ sent \in BOOLEAN /\ asked \in 0..MaxActs /\ passed \in 0..asked
          /\ \A i \in 1..Len(effects) : effects[i] \in Callers \X Kinds
\* P-STAGE0GATE-01
NoBlockedEffect == \A i \in 1..Len(effects) : effects[i] # <<"nous", "blocked">>
\* P-STAGE0GATE-02 nothing else is refused or lost: it took effect or still waits to.
NothingElseLost == Len(effects) + CountOk(batch) + CountOk(queue) = passed
\* P-STAGE0GATE-03
NeverStored == \A i \in 1..Len(stored) : stored[i] # "blocked"
QueueEmpties == (queue # <<>>) ~> (queue = <<>>)
\* P-STAGE0GATE-05 a Brain with the gate sends none, whatever its menu or its old queue holds.
BrainSendsNone == gated => ~sent
\* P-STAGE0GATE-04
MenuClean == fresh => "blocked" \notin menu /\ {"allowed", "independent"} \subseteq menu
=============================================================================
