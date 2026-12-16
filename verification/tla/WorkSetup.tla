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

\* One selected card at version 1. Recheck permission after inference.
Post ==
    /\ phase = "model"
    /\ draft' \in [structured : BOOLEAN, bounded : BOOLEAN, current : BOOLEAN]
    /\ sent' = IF draft'.structured /\ draft'.bounded /\ draft'.current THEN 1 ELSE 0
    /\ phase' = IF sent' = 1 THEN "receipt" ELSE "done"
    /\ UNCHANGED <<card, action, evidence, outcome, idle>>

Receipt ==
    /\ phase = "receipt"
    /\ outcome' \in [ok : BOOLEAN, sameCard : BOOLEAN, version : 1..3]
    /\ evidence' = (outcome'.ok /\ outcome'.sameCard /\ outcome'.version = sent + 1)
    /\ phase' = "done"
    /\ UNCHANGED <<card, action, draft, sent, idle>>

Fallback ==
    /\ phase = "free"
    /\ outcome' \in [current : BOOLEAN, active : BOOLEAN, attempted : BOOLEAN]
    /\ idle' = IF card.auto /\ outcome'.current /\ ~outcome'.active /\ ~outcome'.attempted
               THEN idle + 1 ELSE idle
    /\ phase' = "done"
    /\ UNCHANGED <<card, action, draft, sent, evidence>>

Next == Poll \/ Post \/ Receipt \/ Fallback \/ (phase = "done" /\ UNCHANGED vars)

\* P-WORKSETUP-01
BuilderOnly == action = "skip" \/
    (card.auto /\ card.assigned /\ card.person /\ card.accepted /\ card.empty /\ ~card.approved /\
      ((action = "define" /\ card.stage = "define") \/
       (action = "set_plan" /\ card.stage = "plan")))

\* P-WORKSETUP-02
GuardedDraft ==
    /\ (sent # 0 => sent = 1 /\ draft.current /\ draft.structured /\ draft.bounded)
    /\ (evidence => sent = 1 /\ outcome.ok /\ outcome.sameCard /\ outcome.version = 2)

\* P-IDLETURN-01
IdleOnce ==
    IF phase = "done" /\ action = "skip" THEN
       idle = (IF outcome.active \/ outcome.attempted \/ ~outcome.current \/ ~card.auto THEN 0 ELSE 1)
    ELSE idle = 0
====
