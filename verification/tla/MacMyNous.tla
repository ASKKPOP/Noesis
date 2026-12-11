------------------------------ MODULE MacMyNous ------------------------------
EXTENDS FiniteSets

CONSTANTS Sessions, Minds, RetiredPaths, None
Phases == {"idle", "claiming", "claimed", "filed", "stopped"}
Submission == [session : Sessions, nous : Minds]
VARIABLES session, phase, filing, claimed, sent, load, visible, path, destination
vars == <<session, phase, filing, claimed, sent, load, visible, path, destination>>

Init ==
    /\ session \in Sessions
    /\ phase = "idle"
    /\ filing = None /\ claimed = None /\ sent = None
    /\ load = None /\ visible = None
    /\ path = None /\ destination = None

Begin(nous) ==
    /\ session \in Sessions /\ phase \in {"idle", "filed", "stopped"}
    /\ filing' = [session |-> session, nous |-> nous]
    /\ phase' = "claiming" /\ claimed' = None /\ sent' = None
    /\ UNCHANGED <<session, load, visible, path, destination>>

ClaimAccepted ==
    /\ phase = "claiming" /\ filing.session = session
    /\ phase' = "claimed" /\ claimed' = filing
    /\ UNCHANGED <<session, filing, sent, load, visible, path, destination>>

Stop ==
    /\ phase \in {"claiming", "claimed"}
    /\ phase' = "stopped"
    /\ UNCHANGED <<session, filing, claimed, sent, load, visible, path, destination>>

File ==
    /\ phase = "claimed" /\ filing.session = session
    /\ phase' = "filed"
    /\ sent' = filing
    /\ UNCHANGED <<session, filing, claimed, load, visible, path, destination>>

BeginLoad ==
    /\ session \in Sessions /\ load = None
    /\ load' = session
    /\ UNCHANGED <<session, phase, filing, claimed, sent, visible, path, destination>>

ReceiveOverview(answer) ==
    /\ load # None
    /\ visible' = IF load = session /\ answer = session THEN answer ELSE visible
    /\ load' = None
    /\ UNCHANGED <<session, phase, filing, claimed, sent, path, destination>>

SwitchSession(next) ==
    /\ next # session
    /\ session' = next /\ visible' = None
    /\ phase' = IF phase \in {"claiming", "claimed"} THEN "stopped" ELSE phase
    /\ UNCHANGED <<filing, claimed, sent, load, path, destination>>

OpenLegacy(url) ==
    /\ path' = url
    /\ destination' = "desktop-download"
    /\ UNCHANGED <<session, phase, filing, claimed, sent, load, visible>>

Next ==
    \/ \E n \in Minds : Begin(n)
    \/ ClaimAccepted \/ Stop \/ File \/ BeginLoad
    \/ \E answer \in Sessions \cup {None} : ReceiveOverview(answer)
    \/ \E next \in Sessions \cup {None} : SwitchSession(next)
    \/ \E url \in RetiredPaths : OpenLegacy(url)

Spec == Init /\ [][Next]_vars

TypeOK ==
    /\ session \in Sessions \cup {None} /\ phase \in Phases
    /\ {filing, claimed, sent} \subseteq Submission \cup {None}
    /\ {load, visible} \subseteq Sessions \cup {None}
    /\ path \in RetiredPaths \cup {None}
    /\ destination \in {"desktop-download", "web-owner-ui", None}

\* P-MACMYNOUS-01
ClaimBeforeFile == sent # None => sent = claimed
\* P-MACMYNOUS-02
VisibleForCurrentSession == visible # None => visible = session
\* P-MACMYNOUS-03
LegacyHandsOff == path \in RetiredPaths => destination = "desktop-download"
=============================================================================
