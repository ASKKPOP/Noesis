--------------------------- MODULE StationAccess ---------------------------
EXTENDS Naturals, Sequences
CONSTANT MaxVersion
VARIABLES version, phase, before, event, ticket, status
vars == <<version, phase, before, event, ticket, status>>
Statuses == {0, 200, 204, 403, 503}
Phases == {"checking", "open", "closed"}

Init == /\ version = 0 /\ phase = "closed"
        /\ before = <<version,phase>> /\ event = "init" /\ ticket = 0 /\ status = 0

Check == /\ event' = "check" /\ version < MaxVersion
         /\ version' = version+1 /\ phase' = "checking"
         /\ ticket' = 0 /\ status' = 0
\* Both hiding the page and leaving it invalidate any outstanding fetch.
Leave == /\ event' = "leave" /\ version < MaxVersion
         /\ version' = version+1 /\ phase' = "closed"
         /\ ticket' = 0 /\ status' = 0
Answer(t,s) ==
    /\ event' = "answer" /\ ticket' = t /\ status' = s
    /\ UNCHANGED version
    /\ phase' = IF phase = "checking" /\ t = version
                THEN IF s = 204 THEN "open" ELSE "closed"
                ELSE phase
Next == /\ before' = <<version,phase>>
        /\ (Check \/ Leave \/ (\E t \in 0..(MaxVersion+1), s \in Statuses : Answer(t,s)))

Spec == Init /\ [][Next]_vars
TypeOK == /\ version \in 0..MaxVersion /\ phase \in Phases
          /\ before \in (0..MaxVersion) \X Phases
          /\ event \in {"init","check","leave","answer"}
          /\ status \in Statuses /\ ticket \in 0..(MaxVersion+1)

\* P-STATION-04 No timers or delivery guarantees. Answers can arrive late,
\* repeat or never arrive, even when no more checks can start.
LatestOnly ==
    /\ event \in {"check","leave"} =>
       /\ version = before[1]+1
       /\ phase = (IF event = "check" THEN "checking" ELSE "closed")
    /\ event = "answer" =>
       /\ version = before[1]
       /\ IF before = <<ticket,"checking">>
          THEN (phase = "open" <=> status = 204) /\ phase # "checking"
          ELSE phase = before[2]
    /\ phase = "open" /\ before[2] # "open" =>
       event = "answer" /\ status = 204 /\ before = <<ticket,"checking">>

\* P-STATION-05 At any state a read can complete for a captured ticket.
\* The room classification combines the selected room and official metadata.
Rooms == {"immigration","public","home","closed","missing","duplicate"}
Plans == {"single","missing","duplicate","malformed"}
Builds == {"same","wrongGrid","wrongCommit","invalid"}
ReadPlan(t,r,plan,build) ==
    IF phase # "open" \/ t # version \/ r \notin {"immigration","public"}
       \/ plan # "single"
    THEN "none"
    ELSE IF r = "immigration" THEN "openFile"
         ELSE IF build = "same" THEN "insideFile" ELSE "none"

PlanPrivacy ==
    \A t \in 0..(MaxVersion+1), r \in Rooms, p \in Plans, b \in Builds :
        LET result == ReadPlan(t,r,p,b)
            valid == phase = "open" /\ t = version /\ p = "single"
        IN /\ result = "openFile" <=> (valid /\ r = "immigration")
           /\ result = "insideFile" <=> (valid /\ r = "public" /\ b = "same")
\* P-STATION-07: a current, cleared room always has a visual representation
\* when its published footprint exists. Only a valid plan can add fixtures.
Display(t, r, p, b, active, footprint, refused) ==
    IF ~active \/ ~footprint \/ phase # "open" \/ t # version
    THEN "none"
    ELSE IF r \in {"home","closed"} THEN "footprint"
         ELSE IF refused THEN "none"
              ELSE IF ReadPlan(t,r,p,b) # "none" THEN "interior" ELSE "footprint"

ProjectionPrivacy ==
    \A t \in 0..(MaxVersion+1), r \in Rooms, p \in Plans, b \in Builds,
       active \in BOOLEAN, footprint \in BOOLEAN, refused \in BOOLEAN :
        LET display == Display(t,r,p,b,active,footprint,refused)
            cleared == active /\ footprint /\ phase = "open" /\ t = version
        IN /\ display # "none" <=> (cleared /\ (~refused \/ r \in {"home","closed"}))
           /\ display = "interior" => r \in {"immigration","public"}
           /\ cleared /\ r \in {"home","closed"} => display = "footprint"
============================================================================
