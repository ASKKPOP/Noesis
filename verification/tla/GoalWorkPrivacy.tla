------------------------------ MODULE GoalWorkPrivacy ------------------------
EXTENDS Naturals, FiniteSets
CONSTANT MaxRounds
Public == {"card", "evidence", "instruction"}
Private == {"telos", "intent", "home", "hook", "skill"}
VARIABLES mode, hook, skill, context, visible, roundN
vars == <<mode, hook, skill, context, visible, roundN>>
Init == /\ mode \in {"configuredPublic", "legacy"}
        /\ hook \in BOOLEAN /\ skill \in BOOLEAN
        /\ context \in SUBSET Private /\ visible = {}
        /\ roundN = 0
Send ==
  /\ roundN < MaxRounds
  /\ roundN' = roundN + 1
  /\ visible' = Public \cup
       IF mode = "legacy" THEN context \cup
          (IF hook THEN {"hook"} ELSE {}) \cup (IF skill THEN {"skill"} ELSE {})
       ELSE {}
  /\ UNCHANGED <<mode, hook, skill, context>>
Next == Send \/ (roundN = MaxRounds /\ UNCHANGED vars)
Spec == Init /\ [][Next]_vars
TypeOK == /\ mode \in {"configuredPublic", "legacy"} /\ hook \in BOOLEAN /\ skill \in BOOLEAN
          /\ context \in SUBSET Private /\ visible \in SUBSET (Public \cup Private)
          /\ roundN \in 0..MaxRounds
\* P-GOALWORKPRIV-01
PublicScope == (mode = "configuredPublic" /\ roundN > 0) =>
  /\ visible \cap Private = {} /\ Public \subseteq visible
\* P-GOALWORKPRIV-02
HookSkillScope == roundN > 0 =>
  IF mode = "legacy"
  THEN (hook => "hook" \in visible) /\ (skill => "skill" \in visible)
  ELSE visible \cap {"hook","skill"} = {}
=============================================================================
