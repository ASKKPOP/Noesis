---- MODULE WorkSetup ----
EXTENDS Naturals
VARIABLES card, action, draft, sent, evidence, outcome, idle, phase
vars == <<card, action, draft, sent, evidence, outcome, idle, phase>>

Cards == [auto : BOOLEAN, assigned : BOOLEAN, person : BOOLEAN, accepted : BOOLEAN,
          stage : {"define", "plan", "other"}, empty : BOOLEAN, approved : BOOLEAN]
Choose(c) ==
    IF c.auto /\ c.assigned /\ c.person /\ c.accepted /\ c.empty /\ ~c.approved THEN
        CASE c.stage = "define" -> "define"
          [] c.stage = "plan" -> "set_plan"
          [] OTHER -> "skip"
    ELSE "skip"

Init == /\ card \in Cards /\ action = "skip" /\ phase = "poll"
        /\ draft = 0 /\ sent = 0 /\ evidence = FALSE /\ outcome = 0 /\ idle = 0

Poll ==
    /\ phase = "poll"
    /\ action' = Choose(card)
    /\ phase' = IF action' = "skip" THEN "free" ELSE "model"
    /\ UNCHANGED <<card, draft, sent, evidence, outcome, idle>>

\* A validated model reply is retained privately at its card version. It is never posted.
Retain ==
    /\ phase = "model"
    /\ draft' \in [structured : BOOLEAN, bounded : BOOLEAN, current : BOOLEAN]
    /\ evidence' = (draft'.structured /\ draft'.bounded /\ draft'.current)
    /\ phase' = "done"
    /\ UNCHANGED <<card, action, sent, outcome, idle>>

Fallback ==
    /\ phase = "free"
    /\ outcome' \in [current : BOOLEAN, active : BOOLEAN, attempted : BOOLEAN]
    /\ idle' = IF card.auto /\ outcome'.current /\ ~outcome'.active /\ ~outcome'.attempted
               THEN idle + 1 ELSE idle
    /\ phase' = "done"
    /\ UNCHANGED <<card, action, draft, sent, evidence>>

Next == Poll \/ Retain \/ Fallback \/ (phase = "done" /\ UNCHANGED vars)

\* P-WORKSETUP-01
BuilderOnly == action = "skip" \/
    (card.auto /\ card.assigned /\ card.person /\ card.accepted /\ card.empty /\ ~card.approved /\
      ((action = "define" /\ card.stage = "define") \/
       (action = "set_plan" /\ card.stage = "plan")))

\* P-WORKSETUP-02
GuardedDraft ==
    /\ sent = 0
    /\ (evidence => draft.current /\ draft.structured /\ draft.bounded)

\* P-IDLETURN-01
IdleOnce ==
    IF phase = "done" /\ action = "skip" THEN
       idle = (IF outcome.active \/ outcome.attempted \/ ~outcome.current \/ ~card.auto THEN 0 ELSE 1)
    ELSE idle = 0
====
