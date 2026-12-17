---- MODULE PublicDefault ----
\* P-PUBDEFAULT-01. A single identity, with a durable preference and a
\* startup environment. "other" covers all supplied values except exact "on".
VARIABLES saved, lastChoice, env, gates, active, phase, verified
Choices == {"unset", "yes", "no"}
Settings == {"missing", "on", "other"}
Flags == {"configured", "automatic", "paused", "compatible"}

Enabled == IF saved = "unset" THEN env \in {"missing", "on"} ELSE saved = "yes"
Init ==
    /\ saved \in Choices /\ lastChoice = saved /\ env \in Settings
    /\ gates \in SUBSET Flags /\ active = FALSE
    /\ phase = "idle" /\ verified = FALSE

Save ==
    /\ "configured" \in gates
    /\ saved' \in {"yes", "no"} /\ lastChoice' = saved'
    /\ active' = FALSE /\ UNCHANGED <<env, gates>>

Restart ==
    /\ env' \in Settings /\ gates' \in SUBSET Flags
    /\ saved' = saved /\ UNCHANGED lastChoice /\ active' = FALSE

Change ==
    /\ gates' \in SUBSET Flags /\ active' = FALSE
    /\ UNCHANGED <<saved, lastChoice, env>>

\* active denotes eligibility for scheduled research, not a completed fetch.
Poll ==
    /\ active' = (Enabled /\ {"configured", "automatic", "compatible"} \subseteq gates
                         /\ "paused" \notin gates)
    /\ UNCHANGED <<saved, lastChoice, env, gates>>

DefaultVars == <<saved,lastChoice,env,gates,active>>

\* P-PUBLICREAD-01. One fixed HTTPS resource. The general search connector
\* flag is independent of the special reader's restricted-provider condition.
ReaderFlags == {"current","genesis","free","restrictedOpenAI","unfinished"}
Automatic == "configured" \in gates /\ "automatic" \in gates /\ "paused" \notin gates

Start ==
    /\ phase = "idle" /\ Enabled /\ Automatic
    /\ \E checks \in SUBSET ReaderFlags :
        /\ ReaderFlags \subseteq checks
        /\ phase' = (IF checks = {"current","genesis","free","restrictedOpenAI","unfinished"}
                     THEN "reading" ELSE "unauthorized")
    /\ UNCHANGED <<saved,lastChoice,env,gates,active,verified>>

\* Model revision changes during the request, including disable then enable.
Invalidate ==
    /\ (Save \/ Restart \/ Change)
    /\ phase' = (IF phase = "reading" THEN "stale" ELSE phase)
    /\ UNCHANGED verified

Receive ==
    /\ phase \in {"reading","stale"}
    /\ \E status \in {200,302,500}, digestOK \in BOOLEAN, recheck \in BOOLEAN :
        /\ LET current == phase = "reading" /\ recheck /\ Enabled /\ Automatic
           IN phase' = IF status = 302 THEN "rejected"
                       ELSE IF current /\ digestOK /\ status = 200 THEN "stored"
                       ELSE "rejected"
        /\ verified' = (phase # "stale" /\ Enabled /\ Automatic /\ recheck /\ digestOK /\ status = 200)
    /\ UNCHANGED DefaultVars

Next == Invalidate \/ Start \/ Receive \/ (Poll /\ UNCHANGED <<phase,verified>>)

ReaderAuthority == phase # "unauthorized" /\ (phase = "reading" => Enabled /\ Automatic)
SourceIntegrity == phase = "stored" => verified
NoRedirect == phase \in {"idle","reading","stale","stored","rejected"}

Durable == saved = lastChoice
Permission == Enabled <=> (lastChoice = "yes" \/ (lastChoice = "unset" /\ env # "other"))
Scheduled == active => Enabled /\ gates = {"configured", "automatic", "compatible"}
====
