---- MODULE GenesisFirst ----
EXTENDS Naturals
\* Each lane represents one independent key. Re-entry includes restarts with
\* persisted rows intact. Authority and visit checks are sampled at dispatch.
VARIABLES lane, saved, before, guards, accepted, votes, who, greeting
Keys == {"space","friend","resource","desk","draft","share"}
Requirements(k) ==
    CASE k = "space" -> {"permission","current","valid"}
      [] k = "friend" -> {"linked","authorized","live","contact","ack"}
      [] k = "resource" -> {"current","genesis","ready","free","unfinished","due"}
      [] k = "desk" -> {"current","refs"}
      [] k = "draft" -> {"sameGoal","recent"}
      [] k = "share" -> {"live","friends","ack"}
People == {1,2}
Greetings == {1,2}

Init == /\ lane \in Keys
        /\ saved \in (IF lane = "desk" THEN 0..1 ELSE {0})
        /\ before = saved /\ guards = {} /\ accepted = FALSE
        /\ votes = {} /\ who = 0 /\ greeting = 0

Attempt ==
    /\ lane \in {"space","friend","resource","desk"}
    /\ guards' \in SUBSET Requirements(lane)
    /\ before' = saved
    /\ accepted' = (guards' = Requirements(lane) /\ (lane = "resource" \/ saved = 0))
    /\ saved' = (IF accepted' /\ lane # "resource" THEN saved + 1 ELSE saved)
    /\ UNCHANGED <<lane,votes,who,greeting>>

\* saved models the common prefix length in Unicode characters.
Draft ==
    /\ lane = "draft" /\ guards' \in SUBSET Requirements(lane)
    /\ saved' \in {0,99,100,101}
    /\ accepted' = ~(guards' = Requirements(lane) /\ saved' >= 100)
    /\ UNCHANGED <<lane,before,votes,who,greeting>>

\* Store offers for a fixed entry as pairs of (person, greeting).
Offer ==
    /\ lane = "share" /\ guards' \in SUBSET Requirements(lane)
    /\ who' \in People /\ greeting' \in Greetings
    /\ LET valid == guards' = {"live","friends","ack"}
       IN /\ votes' = (IF valid THEN votes \cup {<<who',greeting'>>} ELSE votes)
          /\ accepted' = (valid /\ \E other \in People \ {who'} : <<other,greeting'>> \in votes)
    /\ UNCHANGED <<lane,saved,before>>

Expire ==
    /\ lane = "share" /\ accepted' = FALSE /\ guards' = {}
    /\ greeting' \in Greetings
    /\ votes' = votes \ (People \X {greeting'})
    /\ who' = 0 /\ UNCHANGED <<lane,saved,before>>

Next == Attempt \/ Draft \/ Offer \/ Expire

\* P-FIRSTSPACE-01
Space == lane = "space" => saved <= 1 /\ (accepted => before = 0 /\ guards = {"permission","current","valid"})
\* P-FIRSTFRIEND-01
Friend == lane = "friend" => saved <= 1 /\ (accepted => guards = {"linked","authorized","live","contact","ack"})
\* P-FIRSTRESOURCE-01
Resource == lane = "resource" /\ accepted => guards = {"current","genesis","ready","free","unfinished","due"}
\* P-FIRSTDESK-01
Desk == lane = "desk" => (before = 1 => saved = 1 /\ ~accepted) /\ (accepted => guards = {"current","refs"})
\* P-DRAFTOPEN-01
DraftOpening == lane = "draft" /\ guards = {"sameGoal","recent"} /\ saved >= 100 => ~accepted
\* P-REFSHARE-01
Bilateral == lane = "share" =>
    /\ (who = 0 => votes \cap (People \X {greeting}) = {})
    /\ (accepted => guards = {"live","friends","ack"} /\ (People \X {greeting}) \subseteq votes)
====
