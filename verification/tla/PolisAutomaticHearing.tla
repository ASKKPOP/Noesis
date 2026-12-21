-------------------- MODULE PolisAutomaticHearing --------------------
EXTENDS Naturals, FiniteSets, TLC
CONSTANTS Nous, MaxTick, Window, Threshold
VARIABLES now, active, sponsors, phase, opened, deadline, openedCount, argument, proposals, authority, exactArgument, exactProposal, reviewedArg, reviewedProposal, sourceValid
vars == <<now, active, sponsors, phase, opened, deadline, openedCount, argument, proposals, authority, exactArgument, exactProposal, reviewedArg, reviewedProposal, sourceValid>>
Author == 1
Init == /\ now=0 /\ active=Nous /\ sponsors={} /\ phase="drafted"
        /\ opened=0 /\ deadline=0 /\ openedCount=0 /\ argument={} /\ proposals=0
        /\ authority=TRUE /\ exactArgument=TRUE /\ exactProposal=TRUE
        /\ reviewedArg={} /\ reviewedProposal=FALSE /\ sourceValid=TRUE
Tick == /\ now<MaxTick /\ now'=now+1 /\ UNCHANGED <<active,sponsors,phase,opened,deadline,openedCount,argument,proposals,authority,exactArgument,exactProposal,reviewedArg,reviewedProposal,sourceValid>>
Membership == /\ active' \in SUBSET Nous /\ UNCHANGED <<now,sponsors,phase,opened,deadline,openedCount,argument,proposals,authority,exactArgument,exactProposal,reviewedArg,reviewedProposal,sourceValid>>
Cosponsor == /\ phase="drafted" /\ \E s \in active\{Author}: sponsors'=sponsors\cup{s}
             /\ UNCHANGED <<now,active,phase,opened,deadline,openedCount,argument,proposals,authority,exactArgument,exactProposal,reviewedArg,reviewedProposal,sourceValid>>
\* P-POLISAUTO-01. Unique active eligible sponsors and an eligible author, no issuer identity.
Open == /\ phase="drafted" /\ Author \in active /\ Cardinality(sponsors\cap active)>=Threshold
        /\ now+Window<=MaxTick /\ phase'="open" /\ opened'=now /\ deadline'=now+Window /\ openedCount'=openedCount+1
        /\ authority'=(Author \in active /\ Cardinality(sponsors\cap active)>=Threshold)
        /\ UNCHANGED <<now,active,sponsors,argument,proposals,exactArgument,exactProposal,reviewedArg,reviewedProposal,sourceValid>>
\* P-POLISAUTO-03. An exact reviewed argument can be inserted only once by an eligible current Nous.
Arg == /\ phase="open" /\ now>=opened /\ now<=deadline /\ sourceValid /\ \E a \in (active\cap reviewedArg)\argument: argument'=argument\cup{a}
       /\ exactArgument'=(phase="open" /\ now>=opened /\ now<=deadline /\ sourceValid)
       /\ UNCHANGED <<now,active,sponsors,phase,opened,deadline,openedCount,proposals,authority,exactProposal,reviewedArg,reviewedProposal,sourceValid>>
\* P-POLISAUTO-02. Inclusive debate interval; deterministic closure cannot issue an identity or vote.
Close == /\ phase="open" /\ now>deadline /\ phase'="closed" /\ UNCHANGED <<now,active,sponsors,opened,deadline,openedCount,argument,proposals,authority,exactArgument,exactProposal,reviewedArg,reviewedProposal,sourceValid>>
\* P-POLISAUTO-04. The unchanged bill is proposed only by its current authorized author after debate.
Propose == /\ phase="closed" /\ sourceValid /\ reviewedProposal /\ Author \in active /\ Cardinality(sponsors\cap active)>=Threshold
           /\ phase'="proposed" /\ proposals'=proposals+1
           /\ exactProposal'=(phase="closed" /\ sourceValid /\ reviewedProposal /\ now>deadline /\ Author \in active /\ Cardinality(sponsors\cap active)>=Threshold)
           /\ UNCHANGED <<now,active,sponsors,opened,deadline,openedCount,argument,authority,exactArgument,reviewedArg,reviewedProposal,sourceValid>>
ReviewArg == /\ phase="open" /\ sourceValid /\ \E a \in active: reviewedArg'=reviewedArg\cup{a}
             /\ UNCHANGED <<now,active,sponsors,phase,opened,deadline,openedCount,argument,proposals,authority,exactArgument,exactProposal,reviewedProposal,sourceValid>>
ReviewProposal == /\ phase="closed" /\ Author \in active /\ sourceValid /\ reviewedProposal'=TRUE
                  /\ UNCHANGED <<now,active,sponsors,phase,opened,deadline,openedCount,argument,proposals,authority,exactArgument,exactProposal,reviewedArg,sourceValid>>
ChangeSource == /\ sourceValid' \in BOOLEAN /\ UNCHANGED <<now,active,sponsors,phase,opened,deadline,openedCount,argument,proposals,authority,exactArgument,exactProposal,reviewedArg,reviewedProposal>>
Next == ReviewArg \/ ReviewProposal \/ ChangeSource \/ Tick \/ Membership \/ Cosponsor \/ Open \/ Arg \/ Close \/ Propose
Spec == Init /\ [][Next]_vars
TypeOK == /\ now \in 0..MaxTick /\ active \subseteq Nous /\ sponsors \subseteq Nous\{Author}
          /\ phase \in {"drafted","open","closed","proposed"} /\ opened \in 0..MaxTick /\ deadline \in 0..MaxTick
          /\ openedCount \in 0..1 /\ proposals \in 0..1 /\ argument \subseteq Nous
          /\ authority \in BOOLEAN /\ exactArgument \in BOOLEAN /\ exactProposal \in BOOLEAN
          /\ reviewedArg \subseteq Nous /\ reviewedProposal \in BOOLEAN /\ sourceValid \in BOOLEAN
Authority == authority /\ (phase#"drafted"=>openedCount=1 /\ deadline=opened+Window)
Deadline == (phase \in {"closed","proposed"}=>now>deadline)
Arguments == exactArgument /\ argument \subseteq reviewedArg /\ (argument#{}=>openedCount=1)
Proposal == exactProposal /\ (proposals=1=>phase="proposed" /\ openedCount=1 /\ now>deadline /\ reviewedProposal)
=====================================================================
