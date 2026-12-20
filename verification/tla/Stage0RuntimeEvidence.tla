----------------------------- MODULE Stage0RuntimeEvidence -----------------------------
EXTENDS Naturals
\* A single reviewed case within one exact runtime/action binding. The other ten
\* cases and other registrations are abstracted as present or missing. Marker and
\* pass counts range 0..2; 2 represents conflicting/duplicate evidence.
VARIABLES phase, reviewed, selectorMatches, exitPassed, passCount, markerCount,
          markerMatches, sourceCurrent, artifactCurrent, environmentSafe,
          othersCertified, receipt, certified, plannerEnabled
vars == <<phase, reviewed, selectorMatches, exitPassed, passCount, markerCount,
          markerMatches, sourceCurrent, artifactCurrent, environmentSafe,
          othersCertified, receipt, certified, plannerEnabled>>
ReadyCase == reviewed /\ selectorMatches /\ exitPassed /\ passCount = 1 /\ markerCount = 1
             /\ markerMatches /\ sourceCurrent /\ artifactCurrent /\ environmentSafe
Init == /\ phase = "prepared" /\ reviewed \in BOOLEAN /\ selectorMatches \in BOOLEAN
        /\ exitPassed \in BOOLEAN /\ passCount \in 0..2 /\ markerCount \in 0..2
        /\ markerMatches \in BOOLEAN /\ sourceCurrent = TRUE /\ artifactCurrent = TRUE
        /\ environmentSafe = TRUE /\ othersCertified \in BOOLEAN
        /\ receipt = FALSE /\ certified = FALSE /\ plannerEnabled = FALSE
ChangeSource == /\ phase = "prepared" /\ sourceCurrent /\ sourceCurrent' = FALSE
                /\ UNCHANGED <<phase, reviewed, selectorMatches, exitPassed, passCount, markerCount,
                               markerMatches, artifactCurrent, environmentSafe, othersCertified, receipt,
                               certified, plannerEnabled>>
ChangeArtifact == /\ phase = "prepared" /\ artifactCurrent /\ artifactCurrent' = FALSE
                  /\ UNCHANGED <<phase, reviewed, selectorMatches, exitPassed, passCount, markerCount,
                                 markerMatches, sourceCurrent, environmentSafe, othersCertified, receipt,
                                 certified, plannerEnabled>>
Evaluate == /\ phase = "prepared" /\ phase' = "evaluated" /\ receipt' = ReadyCase
            /\ certified' = (ReadyCase /\ othersCertified)
            /\ UNCHANGED <<reviewed, selectorMatches, exitPassed, passCount, markerCount, markerMatches,
                           sourceCurrent, artifactCurrent, environmentSafe, othersCertified, plannerEnabled>>
Next == ChangeSource \/ ChangeArtifact \/ Evaluate \/ (phase = "evaluated" /\ UNCHANGED vars)
Spec == Init /\ [][Next]_vars
TypeOK == /\ phase \in {"prepared", "evaluated"} /\ passCount \in 0..2 /\ markerCount \in 0..2
          /\ reviewed \in BOOLEAN /\ selectorMatches \in BOOLEAN /\ exitPassed \in BOOLEAN
          /\ markerMatches \in BOOLEAN /\ sourceCurrent \in BOOLEAN /\ artifactCurrent \in BOOLEAN
          /\ environmentSafe \in BOOLEAN /\ othersCertified \in BOOLEAN /\ receipt \in BOOLEAN
          /\ certified \in BOOLEAN /\ plannerEnabled \in BOOLEAN
\* P-GOALRUNTIME-01
ExactEvidence == receipt => reviewed /\ selectorMatches /\ exitPassed /\ passCount = 1 /\ markerCount = 1
                           /\ markerMatches /\ sourceCurrent /\ artifactCurrent
\* P-GOALRUNTIME-02
CompleteEvidence == certified => receipt /\ othersCertified
\* P-GOALRUNTIME-03
IsolatedEvaluation == environmentSafe /\ ~plannerEnabled
=============================================================================
