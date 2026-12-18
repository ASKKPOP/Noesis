--------------------------- MODULE DesktopChat ---------------------------
EXTENDS FiniteSets

CONSTANTS Models, Endpoints
Providers == {"ollama", "omlx", "claude", "openai"}
Local == {"ollama", "omlx"}
None == "none"
Choices == { [provider |-> p, model |-> m, endpoint |-> e] :
                p \in Local, m \in Models, e \in Endpoints }
           \cup { [provider |-> p, model |-> m, endpoint |-> None] :
                     p \in Providers \ Local, m \in Models }

VARIABLES selected, running, lastLaunch, lastSend
vars == <<selected, running, lastLaunch, lastSend>>
Stopped == [provider |-> None, model |-> None, endpoint |-> None]
Empty == [chosen |-> Stopped, actual |-> Stopped]

Init == /\ selected \in Choices
        /\ running = Stopped
        /\ lastLaunch = Empty
        /\ lastSend = Empty

Select(choice) == /\ selected' = choice
                  /\ UNCHANGED <<running, lastLaunch, lastSend>>

\* The shell and Advanced environment may supply any conflicting model settings.
\* P-DESKCHAT-02: the Desktop choice is authoritative at launch.
Restart(extra) == /\ extra \in Choices
                  /\ running' = selected
                  /\ lastLaunch' = [chosen |-> selected, actual |-> running']
                  /\ UNCHANGED <<selected, lastSend>>

Stop == /\ running' = Stopped
        /\ UNCHANGED <<selected, lastLaunch, lastSend>>

\* P-DESKCHAT-01: a new chat or discussion turn may only reach the current choice.
Send == /\ running = selected
        /\ lastSend' = [chosen |-> selected, actual |-> running]
        /\ UNCHANGED <<selected, running, lastLaunch>>

Next == \/ \E c \in Choices : Select(c)
        \/ \E e \in Choices : Restart(e)
        \/ Stop
        \/ Send

Spec == Init /\ [][Next]_vars

TypeOK == /\ selected \in Choices
          /\ running \in Choices \cup {Stopped}
          /\ lastLaunch \in [chosen : Choices \cup {Stopped}, actual : Choices \cup {Stopped}]
          /\ lastSend \in [chosen : Choices \cup {Stopped}, actual : Choices \cup {Stopped}]

SendMatches == lastSend.chosen = lastSend.actual
LaunchFollowsChoice == lastLaunch.chosen = lastLaunch.actual
=============================================================================
