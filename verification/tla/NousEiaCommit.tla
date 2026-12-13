------------------------- MODULE NousEiaCommit -------------------------
EXTENDS Naturals
CONSTANTS Days, MaxRevision, MaxGrant, Windows
VARIABLES now, head, lastWindow, reviewHead, deadline, mode, active, paired, grant
vars == <<now, head, lastWindow, reviewHead, deadline, mode, active, paired, grant>>

Init ==
    /\ now = 1 /\ head = 1 /\ lastWindow = 0 /\ reviewHead = 0
    /\ deadline = 0 /\ mode = "saved" /\ active = TRUE /\ paired = TRUE /\ grant = 0

Configure(m) ==
    /\ active /\ (m = "nous" => paired)
    /\ (m # mode => grant < MaxGrant)
    /\ grant' = IF m = mode THEN grant ELSE grant + 1
    /\ mode' = m
    /\ deadline' = IF m = "paused" THEN 0 ELSE IF m = mode THEN deadline ELSE now
    /\ UNCHANGED <<now, head, lastWindow, reviewHead, active, paired>>

ManualSave(w) ==
    /\ active /\ head < MaxRevision
    /\ head' = head + 1 /\ lastWindow' = w
    /\ UNCHANGED <<now, deadline, mode, active, paired, grant, reviewHead>>

Control ==
    \/ /\ now' \in Days /\ now' > now
       /\ UNCHANGED <<deadline, active, paired, mode, head, lastWindow, reviewHead, grant>>
    \/ /\ active' = ~active
       /\ UNCHANGED <<now, deadline, paired, mode, head, lastWindow, reviewHead, grant>>
    \/ /\ paired' = ~paired
       /\ UNCHANGED <<now, deadline, active, mode, head, lastWindow, reviewHead, grant>>

\* P-NEIA-01. Each request may come from a stale read or an unauthorized caller.
\* Equality means identical readings and provenance for the current window.
Commit(auth, g, base, run, w, same) ==
    /\ auth /\ active /\ paired /\ mode = "nous"
    /\ g = grant /\ base = head /\ run = deadline /\ deadline # 0 /\ deadline <= now
    /\ w >= lastWindow /\ (same => w = lastWindow)
    /\ (same \/ head < MaxRevision)
    /\ head' = IF same THEN head ELSE head + 1
    /\ lastWindow' = w
    /\ reviewHead' = head'
    /\ deadline' = deadline + 7 * (1 + (now - deadline) \div 7)
    /\ UNCHANGED <<now, mode, active, paired, grant>>

Next ==
    \/ Control
    \/ \E m \in {"saved", "paused", "nous"} : Configure(m)
    \/ \E w \in Windows \cup {0} : ManualSave(w)
    \/ \E a, s \in BOOLEAN, b \in 1..MaxRevision, d \in {0, 1, 2, 8, 9, 15, 16},
           w \in Windows, g \in 0..MaxGrant : Commit(a, g, b, d, w, s)

Spec == Init /\ [][Next]_vars
TypeOK ==
    /\ now \in Days /\ head \in 1..MaxRevision /\ reviewHead \in 0..head
    /\ lastWindow \in Windows \cup {0}
    /\ mode \in {"saved", "paused", "nous"} /\ (mode = "paused" => deadline = 0)
    /\ grant \in 0..MaxGrant /\ deadline \in 0..(now + 7) /\ active \in BOOLEAN /\ paired \in BOOLEAN

\* Mutating a lock-time guard cannot leave a valid accepted transition.
SafeStep ==
    /\ (reviewHead' # reviewHead =>
            active /\ paired /\ mode = "nous" /\ deadline > 0 /\ deadline <= now
            /\ deadline' > now /\ reviewHead' = head' /\ lastWindow' >= lastWindow)
    /\ (mode' = mode /\ deadline' # deadline /\ mode = "nous" =>
            active /\ paired /\ deadline > 0 /\ deadline <= now
            /\ deadline' > now /\ (deadline' - deadline) % 7 = 0
            /\ reviewHead' = head' /\ lastWindow' >= lastWindow)
    /\ (\A a, s \in BOOLEAN, b \in 1..MaxRevision, d \in 0..(now + 7),
             w \in Windows, g \in 0..MaxGrant :
          Commit(a,g,b,d,w,s) =>
          /\ a /\ g = grant /\ b = head /\ d = deadline /\ active /\ paired /\ mode = "nous"
          /\ IF s THEN UNCHANGED head ELSE head' = head + 1)

Safety == [][SafeStep]_vars
==========================================================================
